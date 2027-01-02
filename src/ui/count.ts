import { BODIES } from '../sky/bodies';
import { COUNTED, MODELS, SOURCES, UNIT_DENSITIES, UNIT_SIZES, ageWords, eraAt, estimate } from '../sky/craters';
import type { Age, Counted, Model, SourceKey } from '../sky/craters';
import { toCsv } from '../sky/csv';
import { PATCHES, SIDES, areaFrom, fetchExamples, freeArea, matchUp, photoUrl, spotOn } from '../sky/patches';
import type { Area, Known, Mark } from '../sky/patches';
import { fetchIds } from '../sky/rocks';
import { SHEETS, eraText } from '../sky/strata';
import { mapUrl } from '../world/mapped';
import { ALL, Board, CELLS, cellAt, sizeText } from './board';
import { plotOf } from './countplot';
import { COLORS, linked, make } from './figure';
import { save, saveCsv } from './save';
import { number, spotText } from './words';
import './count.css';

// ============================================================
// クレーターを数えて、土地の年齢を求める画面(FR-87)
//  - 一覧(8つの区画と、好きな所)から選び、写真に印を付けると、大きさごとの数・密度・年齢の見積もり・累積の図が出る
//  - 答え合わせをするまで、公表されている値と、見本の印は伏せておく。印がないまま答えを見たときは、見本の印で計算する
//  - 開いている所は、リンク(#count=…)と同じ。ブラウザの「戻る」で、前の所に戻る
// ============================================================

const KEY = 'cosmoliner-count';
const MOST = 600; // 1か所の、印の数の上限
const IDEA = [
  '小天体は、どの土地にも、同じようにぶつかります。長くさらされた土地ほど、クレーターがたくさんたまります。',
  '月では、持ち帰った岩の年齢と、そこのクレーターの数を比べて、「何年で何個たまるか」の式が作られました。小さいクレーターほど多いので、「大きさごとの割合」の式と、組にして使います。',
  '火星と水星の岩は、まだ持ち帰られていません。月の式を、小天体の来かたや重力の違いに合わせて直して、当てはめています。',
  '年齢の幅は、数の偶然のばらつきだけから計算しています。この幅に入る確からしさは、68%です。式そのものの不確かさは、入っていません。',
];
const LIMITS = [
  '慣れた研究者どうしでも、同じ写真から数えた数に、±20%から、多い所で±45%ほどの差があります。',
  '直径を1割大きく測ると、数は、1 km ほどの物で4割、10〜30 km の物で1〜2割増えます。円は、ふちのいちばん高い所に合わせます。くずれた物では、平らな底のふちではなく、その外側です。',
  '丘を、クレーターと取り違えることがあります。くぼみは、光の来る側のふちが暗く、反対側が明るく見えます。丘は、その逆です。',
  '大きな衝突で飛び散った岩も、クレーターを作ります(二次クレーター)。群れや列になっている物を数えると、実際より古い年齢が出ます。',
  '溶岩、風、水、あとからの衝突は、クレーターを消します。出てくるのは、土地ができた年代ではなく、最後に消されてからの年数のことがあります。',
  '年齢の違う土地が、枠の中にまざっていると、間の値になります。研究では、地質図で同じ単元の中だけを選びます。',
  '小さすぎる物は、写真の粗さで見落とします。10画素ほどより大きい物だけを使います。太陽が高いときの写真も、影が短くて、見落としやすくなります。',
];
const WHY = '金星は、クレーターが全体で約900個しかなく、場所ごとの差がはっきりしません。地球では、雨や風とプレートの動きで、ほとんど消えます。木星・土星・天王星・海王星には、固い地面がありません。';
const HINT = 'クレーターのふちから、反対側のふちへ滑らせると、円が付きます。円をたたくと、直せます。';
const CREDITS: Record<Counted, string> = {
  moon: '写真: NASA/GSFC/アリゾナ州立大学(LRO)、USGS。高さ: NASA/GSFC/MIT(LRO)、JAXA(かぐや)、USGS',
  mercury: '写真: NASA/ジョンズ・ホプキンズ大学応用物理研究所/ワシントン・カーネギー協会(メッセンジャー)、USGS',
  mars: '写真: NASA/JPL/アリゾナ州立大学(マーズ・オデッセイ、THEMIS)、USGS。高さ: ESA/DLR/ベルリン自由大学(マーズ・エクスプレス)、NASA/GSFC(MOLA)、USGS',
};
const ELYSIUM = '写真: NASA/JPL/MSSS(マーズ・リコネサンス・オービター、CTX)、USGS。高さ: ESA/DLR/ベルリン自由大学(マーズ・エクスプレス)、NASA/GSFC(MOLA)、USGS';
const creditOf = ({ key, at }: Area) => `${key === 'elysium' ? ELYSIUM : CREDITS[at]}。加工して作成`;
// 好きな所で比べる、公表されている値
const AROUND: Record<Counted, readonly Known[]> = {
  moon: PATCHES.find(({ id }) => id === 'farside')!.known.filter(({ dot }) => dot),
  mercury: [
    { what: 'カロリス盆地の中、20 km 以上', text: '29 ± 4', from: 'basins', dot: [20, 29, 4] },
    { what: 'トルストイ盆地から飛び散った物の上、20 km 以上', text: '93 ± 15', from: 'basins', dot: [20, 93, 15] },
  ],
  mars: [],
};

// ---- 記録 ----
interface Note {
  marks: readonly Mark[];
  size: number;  // 数える大きさの下限
  seen: number;  // 見おえたマス
  open: boolean; // 答え合わせをしたか
}
class Notes {
  private readonly all: Record<string, Note> = {};

  constructor() {
    let kept: unknown = null;
    try {
      kept = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    } catch { /* 読めない記録は、使わない */ }
    for (const [key, old] of Object.entries((kept ?? {}) as Record<string, Partial<Note> | null>)) {
      const area = areaFrom(key);
      if (!area || area.key !== key || !Array.isArray(old?.marks)) continue;
      const marks = old.marks.filter((mark) => Array.isArray(mark) && mark.length >= 3 && mark.every(Number.isFinite) && mark[2] > 0).slice(0, MOST) as unknown as Mark[];
      this.all[key] = { marks, size: area.sizes.includes(old.size!) ? old.size! : area.sizes[0], seen: Number(old.seen) & ALL, open: old.open === true };
    }
  }

  of({ key, sizes }: Area): Note {
    return this.all[key] ?? { marks: [], size: sizes[0], seen: 0, open: false };
  }

  put({ key }: Area, note: Note): void {
    if (note.marks.length || note.open || note.seen) this.all[key] = note;
    else delete this.all[key];
    try {
      localStorage.setItem(KEY, JSON.stringify(this.all));
    } catch { /* 残せないブラウザ */ }
  }

  // 好きな所で付けた印のある区画
  get free(): Area[] {
    return Object.keys(this.all).flatMap((key) => { const area = areaFrom(key); return area && !area.patch ? [area] : []; });
  }
}

const nameOf = ({ patch, lat, lon }: Area) => patch?.name ?? spotText({ lat, lon }, 1);
const perMillion = (count: number, area: number) => (1e6 * count) / area;
const AGREE = '誤差の範囲で合う';
const kmText = (d: number) => `${number(d, d % 1 ? 1 : 0)} km`;
const tie = (words: string) => words.replace(/(\d) (?=[a-z])|(km) (?=以上)/gi, '$1$2\u00a0'); // 数と単位の間で、行を変えない

function button(words: string, run: () => void, name = ''): HTMLButtonElement {
  const one = make('button', words, name);
  one.addEventListener('click', run);
  return one;
}
function paragraphs(words: readonly string[], list = false): HTMLElement {
  const box = make(list ? 'ul' : 'div', '', 'count-words');
  box.append(...words.map((text) => make(list ? 'li' : 'p', tie(text))));
  return box;
}
function fold(title: string, ...inside: HTMLElement[]): HTMLDetailsElement {
  const box = make('details');
  box.append(make('summary', title), ...inside);
  return box;
}
function table(head: readonly string[], rows: readonly HTMLTableRowElement[], name: string): HTMLTableElement {
  const [all, top, line, body] = [make('table', '', name), make('thead'), make('tr'), make('tbody')];
  line.append(...head.map((words) => make('th', words)));
  top.append(line);
  body.append(...rows);
  all.append(top, body);
  return all;
}
function row(name: string, ...cells: readonly (string | readonly [string, string] | HTMLElement)[]): HTMLTableRowElement {
  const line = make('tr', '', name);
  line.append(...cells.map((cell, i) => {
    const one = make(i ? 'td' : 'th');
    if (cell instanceof HTMLElement) one.append(cell);
    else if (typeof cell === 'string') one.textContent = tie(cell);
    else one.append(tie(cell[0]), make('small', cell[1]));
    return one;
  }));
  return line;
}

export class Counter {
  private readonly root = make('dialog');
  private readonly notes = new Notes();
  private readonly board = new Board({ changed: () => this.keep(), looked: () => this.paintTools() });
  private readonly title = make('h2');
  private readonly back = Object.assign(make('a', '← 一覧', 'count-back'), { href: '#count=' });
  private readonly index = make('div', '', 'count-index');
  private readonly work = make('div', '', 'count-work');
  private readonly tools = make('div', '', 'count-tools');
  private readonly say = make('div', '', 'count-say');
  private readonly side = make('div', '', 'count-side');
  private readonly about = make('div');
  private readonly results = make('div');
  private readonly answer = make('div');
  private readonly more = make('div');
  private area: Area | null = null;
  private limit = 1;
  private model = 0;
  private opened = false;  // 答え合わせをしたか
  private partly = false;  // 見おえたマスだけを数えるか
  private overlay = true;  // 見本の印を重ねるか
  private relief = false;  // 高さの図を出しているか
  private example: readonly Mark[] = [];
  private lost: readonly Mark[] = []; // 見本のうち、見落とした物
  private sought: Mark | null = null;  // 順に見ている、見落とした物
  private turn = 0;                    // その番号
  private unit: { name: string; era: string; share: number; code: string } | null = null; // 好きな所の、地質図の単元
  private pictures = new Map<boolean, Promise<HTMLImageElement | HTMLCanvasElement>>();
  private wide = 0;

  constructor() {
    const { root, back, title, index, work, tools, say, side, board } = this;
    root.id = 'count';
    root.setAttribute('aria-label', 'クレーターを数えて、土地の年齢を求める');
    title.tabIndex = -1;
    const head = make('header', '', 'count-head');
    const shut = button('×', () => this.close(), 'count-close');
    shut.setAttribute('aria-label', '閉じる');
    head.append(back, title, shut);
    const photo = make('div', '', 'count-photo');
    say.setAttribute('role', 'status');
    photo.append(board.root, say, tools);
    side.append(this.about, this.results, this.answer, this.more);
    work.append(photo, side);
    root.append(head, index, work);
    document.addEventListener('keydown', (e) => { if (this.open) e.stopPropagation(); }); // 開いている間のキーを、後ろの操縦に渡さない
    root.addEventListener('close', () => {
      document.body.classList.remove('counting');
      if (location.hash.startsWith('#count=')) history.replaceState(null, '', location.pathname + location.search);
    });
    document.body.append(root);
    new ResizeObserver(() => {
      if (Math.abs(this.results.clientWidth - this.wide) > 6) this.calculate();
    }).observe(side);
  }

  get open(): boolean {
    return this.root.open;
  }

  close(): void {
    if (this.root.open) this.root.close();
  }

  // key は、区画の名前か「天体,緯度,東経,1辺」。空か、読めなければ、一覧を出す
  show(key: string): void {
    const area = areaFrom(key);
    const hash = `#count=${area?.key ?? ''}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
    if (!this.root.open) {
      this.root.showModal();
      document.body.classList.add('counting');
    }
    this.root.classList.toggle('listing', !area);
    this.title.textContent = area ? area.patch?.title ?? `${BODIES[area.at].name}の、好きな所で数える` : 'クレーターを数えて、土地の年齢を求める';
    if (!area) this.list();
    else if (area.key !== this.area?.key) this.enter(area);
    this.area = area;
    (area ? this.board.root : this.title).focus({ preventScroll: true });
  }

  // ---- 一覧 --------------------------------------------------------------
  private list(): void {
    this.area = null;
    const cards = make('div', '', 'count-cards');
    cards.append(...PATCHES.map(({ id }, i) => this.card(areaFrom(id)!, i)));
    const free = this.notes.free;
    const kept = make('div', '', 'count-cards');
    kept.append(...free.map((area) => this.card(area, -1)));
    const head = (words: string) => make('h3', words);
    this.index.replaceChildren(
      make('p', IDEA[0], 'count-lead'),
      head('区画を選ぶ'), make('p', '探査機の写真の上で、クレーターに印を付けます。数え終わったら、公表されている値と、見本の印に照らし合わせます。'), cards,
      head('好きな所で数える'), this.form(), make('p', '「自由に飛ぶ」で月・火星・水星に近づいて、地図の道具の「クレーターを数える」を押すと、照準の先をここで開けます。', 'count-foot'), ...(free.length ? [kept] : []),
      fold('どうして、年齢が分かるか', paragraphs(IDEA)), fold('この方法の限界', paragraphs(LIMITS, true)),
      fold('ほかの惑星で数えないわけ', paragraphs([WHY])), this.sources(['tool', 'people', 'review', 'basins', 'mars']),
    );
  }

  private card(area: Area, at: number): HTMLElement {
    const { marks, open } = this.notes.of(area);
    const link = Object.assign(make('a', '', 'count-card'), { href: `#count=${area.key}` });
    link.style.setProperty('--dot', COLORS[area.at]);
    const words = make('span');
    words.append(make('small', `${BODIES[area.at].name} ┆ ${number(area.side)} km四方`), make('b', area.patch?.title ?? nameOf(area)), ...(area.patch ? [area.patch.name] : []));
    if (at >= 0) {
      const view = make('i');
      view.style.background = `url(${mapUrl('count/index.webp')}) ${(100 * at) / (PATCHES.length - 1)}% 0 / ${100 * PATCHES.length}% 100%`;
      link.append(view);
    }
    link.append(words, make('em', `${marks.length ? `印 ${marks.length}` : ''}${open ? ' 答え合わせ済' : ''}`));
    return link;
  }

  private form(): HTMLFormElement {
    const form = make('form', '', 'count-form');
    const field = (words: string, input: HTMLInputElement | HTMLSelectElement) => { const label = make('label', words); label.append(input); return label; };
    const choose = (options: readonly (readonly [string, string])[]) => { const list = make('select'); list.append(...options.map(([value, words]) => Object.assign(make('option', words), { value }))); return list; };
    const degrees = (most: number, value: number) => Object.assign(make('input'), { type: 'number', min: String(-most), max: String(most), step: 'any', required: true, value: String(value) });
    const body = choose(COUNTED.map((kind) => [kind, BODIES[kind].name]));
    const side = choose(SIDES.map((one) => [String(one), `${number(one)} km四方`]));
    const [lat, lon] = [degrees(90, 26), degrees(360, 4)];
    form.append(field('天体', body), field('緯度(南は−)', lat), field('東経(西は−)', lon), field('広さ', side), make('button', 'ここを数える', 'go'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      location.hash = `count=${freeArea(body.value as Counted, Number(lat.value), Number(lon.value), Number(side.value)).key}`;
    });
    return form;
  }

  // ---- 数える ------------------------------------------------------------
  private enter(area: Area): void {
    this.area = area;
    const { marks, size, seen, open } = this.notes.of(area);
    Object.assign(this, { limit: size, model: 0, opened: open, partly: false, overlay: true, relief: false, example: [], lost: [], sought: null, turn: 0, unit: null, pictures: new Map() });
    this.board.open(area.side, marks, seen);
    this.side.scrollTop = this.work.scrollTop = 0; // 縦長の画面では、写真ごと動く
    this.describe(area);
    this.calculate();
    this.paintTools();
    void this.showPicture();
    if (area.patch) fetchExamples().then((all) => this.learn(area, () => { this.example = all[area.key]; }), () => { /* 見本がなくても、数えられる */ });
    else void this.survey(area).then((unit) => this.learn(area, () => { this.unit = unit; this.describe(area); }), () => { /* 地質図がなくても、数えられる */ });
  }

  // あとから届いた物を受け取る。別の所へ移っていたら、捨てる
  private learn(area: Area, take: () => void): void {
    if (this.area !== area) return;
    take();
    this.calculate();
  }

  // 枠の中で、いちばん広い地質図の単元
  private async survey({ at, side, ...place }: Area): Promise<typeof this.unit> {
    const { ids, wide, tall } = await fetchIds(at, true);
    const counts = new Map<number, number>();
    const n = 15;
    for (let i = 0; i < n * n; i++) {
      const { lat, lon } = spotOn({ at, ...place }, (((i % n) + 0.5) / n - 0.5) * side, ((Math.floor(i / n) + 0.5) / n - 0.5) * side);
      const id = ids[Math.min(tall - 1, Math.floor(((90 - lat) / 180) * tall)) * wide + Math.min(wide - 1, Math.floor(((lon + 180) / 360) * wide))];
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const [id, count] = [...counts].reduce((best, one) => (one[1] > best[1] ? one : best));
    const unit = SHEETS[at].units[id - 1];
    return unit ? { name: unit.name, era: eraText(SHEETS[at], unit), share: count / (n * n), code: unit.code } : null;
  }

  private async showPicture(): Promise<void> {
    const { area, relief, board } = this;
    if (!area) return;
    let picture = this.pictures.get(relief);
    if (!picture) {
      board.show(null, area.patch ? '写真を読み込んでいます…' : '地図の写真を、平らに写しています…');
      picture = area.patch ? fetchImage(photoUrl(area.patch.id, relief)) : import('../world/flat').then(({ flatten }) => flatten(area, relief));
      this.pictures.set(relief, picture);
    }
    try {
      const ready = await picture;
      if (this.area === area && this.relief === relief) board.show(ready);
    } catch (error) {
      console.warn('写真を読み込めませんでした', error);
      if (this.area !== area) return;
      this.pictures.delete(relief);
      if (this.relief === relief) board.show(null, '写真を読み込めませんでした。通信を確かめて、もう一度開いてください');
    }
  }

  private describe(area: Area): void {
    const { at, lat, lon, side, patch } = area;
    const place = make('p', '', 'count-place');
    place.append(...[BODIES[at].name, ...(patch ? [`${patch.name}${patch.latin ? `(${patch.latin})` : ''}`] : []), spotText({ lat, lon }, 2), `${number(side)} km四方`].map((words) => make('span', words)));
    const { unit } = this;
    const ground = unit ? [`地質図では、この枠の${unit.share > 0.99 ? '全体' : `約${Math.round(100 * unit.share)}%`}が「${unit.name}」(${unit.era})です。${unit.share < 0.7 ? '年齢の違う土地がまざっているので、求まる年齢は、間の値になります。' : ''}`] : [];
    this.about.replaceChildren(
      place, ...(patch ? [patch.back, patch.look] : [`地図の上で選んだ所です。大きいクレーターから順に、ふちに合わせて円を付けます。${area.relief ? 'くずれて浅くなった物は、「高さの図」のほうが見つかることがあります。' : '水星の地図は、太陽の高さが違うときの写真を、つないであります。影の短い所では、クレーターを見落としやすくなります。'}`, ...ground]).map((words) => make('p', tie(words))),
    );
    const from = patch ? [...new Set(patch.known.map(({ from: key }) => key))] : at === 'moon' ? ['highlands' as const] : at === 'mars' ? ['mars' as const] : ['basins' as const];
    const earth = Object.assign(make('a', '惑星の上で見る', 'plain'), { href: `#orbit=${at}&at=${lat.toFixed(3)},${lon.toFixed(3)},${Math.round(2.2 * side)}&look=0,-89&map=${at === 'mars' ? 'infra' : 'photo'}` });
    const tools = make('div', '', 'count-acts');
    const share = button('リンクをコピー', () => {
      const link = `${location.href.replace(/#.*$/, '')}#count=${area.key}`;
      const ask = () => window.prompt('この場所を開くリンク', link);
      if (navigator.clipboard) navigator.clipboard.writeText(link).then(() => { share.textContent = 'コピーしました'; }, ask);
      else ask();
    }, 'plain');
    let sure = false;
    const erase = button('ここの印を全部消す', () => {
      if (!sure) {
        sure = true;
        erase.textContent = 'もう一度押すと、消えます';
        return;
      }
      sure = false;
      erase.textContent = 'ここの印を全部消す';
      this.opened = this.partly = false;
      this.board.seen = 0;
      this.board.clear();
    }, 'plain');
    tools.append(
      button('数と印を保存 (CSV)', () => saveCsv(`cosmoliner-craters-${area.key.replaceAll(',', '_')}.csv`, this.csv(area)), 'plain'),
      button('年代を求める道具の形で保存 (.diam)', () => save(`cosmoliner-craters-${area.key.replaceAll(',', '_')}.diam`, new Blob([this.diam(area)], { type: 'text/plain' })), 'plain'),
      share, earth, erase,
    );
    this.more.replaceChildren(
      fold('どうして、年齢が分かるか', paragraphs(IDEA)), fold('この方法の限界', paragraphs(LIMITS, true)),
      make('h3', '記録と共有'), tools, make('p', '印は、このブラウザの中にだけ残ります。.diam は、研究で使われる道具 Craterstats で開けます。', 'count-foot'),
      this.sources(['tool', ...from, 'people']), make('p', creditOf(area), 'count-foot'),
    );
  }

  private sources(keys: readonly SourceKey[]): HTMLElement {
    const box = make('p', '出典: ', 'count-foot');
    box.append(...linked(keys.map((key) => SOURCES[key])));
    return box;
  }

  // ---- 計算 --------------------------------------------------------------
  // 印がないまま答え合わせをしたら、見本の印で計算する
  private get borrowed(): boolean {
    return this.opened && !this.board.marks.length && this.example.length > 0;
  }

  private get data(): readonly Mark[] {
    return this.borrowed ? this.example : this.board.marks;
  }

  // 真ん中が、数える範囲に入っているか
  private within([x, y]: Mark): boolean {
    const cell = cellAt(x, y, this.area!.side);
    return cell >= 0 && (!this.partly || (this.board.seen & (1 << cell)) > 0);
  }

  private get ground(): number {
    const cells = this.partly ? ones(this.board.seen) : CELLS * CELLS;
    return (this.area!.side ** 2 * cells) / (CELLS * CELLS);
  }

  private count(d: number, skipped = false): number {
    return this.data.filter((mark) => mark[2] >= d && (skipped || !mark[3]) && this.within(mark)).length;
  }

  private age(model: Model, d: number, skipped = false): Age {
    return estimate(model, this.count(d, skipped), this.ground, d);
  }

  private get known(): readonly Known[] {
    const { area, opened, unit } = this;
    if (area!.patch) return opened ? area!.patch.known : [];
    const mean = area!.at === 'mars' ? unit && UNIT_DENSITIES[unit.code] : null;
    return [...AROUND[area!.at], ...(mean ? UNIT_SIZES.flatMap((d, i): Known[] => (d < area!.sizes[0] ? [] : [{ what: `火星の「${unit!.name}」の平均、${d} km 以上`, text: number(mean[i]), from: 'mars', dot: [d, mean[i], 0] }])) : [])];
  }

  // 印が変わったら、残して、計算し直す
  private keep(): void {
    const { area, board, limit, opened } = this;
    if (!area) return;
    if (board.marks.length > MOST) return board.undo();
    this.notes.put(area, { marks: board.marks, size: limit, seen: board.seen, open: opened });
    this.calculate();
    this.paintTools();
  }

  private calculate(): void {
    const { area, board, opened } = this;
    if (!area) return;
    const focus = (document.activeElement as HTMLElement | null)?.dataset.keep;
    if (this.borrowed || !board.seen) this.partly = false;
    board.rule(this.limit, (mark) => mark[2] >= this.limit && !mark[3] && this.within(mark));
    this.write(area);
    this.reply(area);
    board.compare(opened && this.overlay ? this.example : [], this.lost);
    if (focus) this.side.querySelector<HTMLElement>(`[data-keep="${focus}"]`)?.focus({ preventScroll: true });
  }

  private choice(words: string, on: boolean, keep: string, run: () => void): HTMLButtonElement {
    const one = button(words, () => { run(); this.keep(); }, 'pick');
    one.setAttribute('aria-pressed', String(on));
    one.dataset.keep = keep;
    return one;
  }

  private write(area: Area): void {
    const { results, limit, data, ground } = this;
    this.wide = results.clientWidth;
    const models = MODELS[area.at];
    const model = models[this.model];
    if (!data.length) {
      results.replaceChildren(make('h3', '数と、年齢の見積もり'), make('p', '印を付けると、ここに、大きさごとの数と、年齢の見積もりが出ます。', 'count-empty'));
      return;
    }
    const age = (one: Model, d: number, skipped = false) => this.age(one, d, skipped);
    const sizes = area.sizes.map((d) => {
      const n = this.count(d);
      const pick = this.choice(`${kmText(d)} 以上`, d === limit, `size-${d}`, () => { this.limit = d; });
      return row(d === limit ? 'now' : '', pick, [`${n}個`, n ? `± ${number(Math.sqrt(n), 1)}` : ''], [number(perMillion(n, ground)), n ? `± ${number(perMillion(Math.sqrt(n), ground))}` : ''], ageWords(age(model, d)));
    });
    const all = this.count(limit, true);
    if (all > this.count(limit)) sizes.push(row('also', `${kmText(limit)} 以上の、「数えない印」も入れると`, [`${all}個`, ''], [number(perMillion(all, ground)), ''], ageWords(age(model, limit, true))));
    const ways = models.map((one, i) => {
      const value = age(one, limit);
      const pick = this.choice(one.name, i === this.model, `model-${i}`, () => { this.model = i; });
      return row(i === this.model ? 'now' : '', pick, ageWords(value), value.mid === null ? '─' : eraAt(area.at, one, value.mid) ?? '区切りなし');
    });
    const { seen } = this.board;
    const scope = make('div', '', 'count-scope');
    if (seen && seen !== ALL && !this.borrowed) {
      scope.append(this.choice('枠の全体を数える', !this.partly, 'whole', () => { this.partly = false; }), this.choice(`見おえた${ones(seen)}マスだけを数える`, this.partly, 'partly', () => { this.partly = true; }));
    }
    const [main, range] = ageWords(age(model, limit));
    const top = make('p', '', 'count-age');
    top.append(make('small', `${this.borrowed ? '見本の印から' : 'この土地の'}、年齢の見積もり`), main, make('small', range));
    results.replaceChildren(
      make('h3', this.borrowed ? '数と、年齢の見積もり(見本の印による)' : '数と、年齢の見積もり'), top, scope,
      table(['数える大きさ', '個数', '100万 km² あたり', '年齢'], sizes, 'count-sizes'),
      make('p', `真ん中が枠の中(${number(ground)} km²)にある物だけを数えます。大きさを変えて、年齢がどう変わるかを見ましょう。`, 'count-foot'),
      table(['年代の式', '年齢', 'その時代'], ways, 'count-ways'),
      make('p', `${model.name}: ${model.say}`, 'count-foot'),
      plotOf({
        at: area.at, model, area: ground, limit, options: area.sizes, known: this.known,
        sizes: data.filter((mark) => !mark[3] && this.within(mark)).map(([, , d]) => d),
      }, Math.max(220, this.wide || 360)),
    );
  }

  // ---- 答え合わせ --------------------------------------------------------
  private reply(area: Area): void {
    const { answer, known, data } = this;
    this.lost = [];
    const model = MODELS[area.at][this.model];
    const compared = () => table(['比べる値', '公表値', this.borrowed ? '見本の印' : '自分の印'], known.map(({ what, text, dot, age, buried }) => {
      if (age && data.length) {
        const mine = this.age(model, this.limit, buried);
        const says = mine.low > age[1] ? '公表値より古い' : mine.high < age[0] ? '公表値より若い' : AGREE;
        return row('', what, text, [ageWords(mine)[0], `${buried ? '数えない印も入れて、' : ''}${says}`]);
      }
      if (!dot || !data.length) return row('', what, text, '─');
      const n = this.count(dot[0]);
      const [mine, error] = [n, Math.sqrt(n)].map((one) => perMillion(one, this.ground));
      const off = mine / dot[1] - 1;
      return row('', what, text, [`${number(mine)} ± ${number(error)}`, Math.abs(mine - dot[1]) <= error + dot[2] ? AGREE : `${off > 0 ? '+' : '−'}${number(Math.abs(100 * off))}%`]);
    }), 'count-known');
    const spread = make('p', `密度は、100万 km² あたりの個数です。${known.some(({ age }) => age) ? `年齢は、いま選んでいる「${kmText(this.limit)} 以上」と、${model.name} の式での値です。` : ''}研究者どうしでも、±20%から±45%ほどの差があります。個数が少ないほど、偶然のばらつきも大きくなります。`, 'count-foot');
    if (!area.patch) {
      answer.replaceChildren(...(known.length ? [make('h3', '公表されている値と比べる'), compared(), spread] : []));
      return;
    }
    if (!this.opened) {
      const reveal = button('答え合わせをする', () => { this.opened = true; this.keep(); }, 'go');
      reveal.dataset.keep = 'reveal';
      if (!data.length) reveal.textContent = '数えずに、見本の印で答えを見る';
      answer.replaceChildren(make('h3', '答え合わせ'), make('p', '数え終わったら、公表されている値と、見本の印に、照らし合わせましょう。'), reveal);
      return;
    }
    const sample = make('div', '', 'count-acts');
    const words: string[] = [];
    if (this.borrowed) words.push('印がないので、見本の印で計算しています。自分で数えると、自分の結果に変わります。');
    else if (this.example.length) {
      const { found, lost, extra, doubted } = matchUp(this.board.marks.filter((mark) => this.within(mark)), this.example.filter((mark) => this.within(mark)), this.limit);
      this.lost = lost;
      words.push(`見本にある、${kmText(this.limit)} 以上の${found + lost.length}個のうち、${found}個が合いました。見落としは${lost.length}個、見本にない印は${extra}個です。${doubted ? `見本で「数えない印」にした物が、${doubted}個入っています。` : ''}`);
      if (lost.length) sample.append(button('見落としを、順に見る', () => this.seek(0), 'plain'));
    }
    if (this.example.length) {
      const cover = this.choice('見本の印を重ねる', this.overlay, 'overlay', () => { this.overlay = !this.overlay; });
      sample.prepend(cover);
    }
    answer.replaceChildren(
      make('h3', '答え合わせ'), compared(), spread, ...words.map((text) => make('p', text)), sample,
      make('p', '見本の印は、このアプリを作るときに付けた物で、研究者の答えではありません。写真と高さの図で探し、円の大きさは、計算でふちに合わせました。', 'count-foot'),
      make('h3', '分かること'), make('p', tie(area.patch.found)),
      button('答えを伏せて、数え直す', () => { this.opened = false; this.sought = null; this.keep(); }, 'plain'),
    );
  }

  // 見落とした物を、順に大きく写す。見ていた物に印が付いて合ったときは、同じ番号から続ける
  private seek(step: number): void {
    const { lost, sought } = this;
    if (!lost.length) return;
    const at = sought ? lost.indexOf(sought) : -1;
    this.turn = ((at < 0 ? this.turn : at + step) + lost.length) % lost.length;
    this.sought = lost[this.turn];
    this.board.pick(-1);
    this.board.visit(this.sought);
    this.board.root.scrollIntoView({ block: 'nearest' }); // 縦長の画面では、写真が上に隠れている
  }

  private overview(): void {
    this.sought = null;
    this.board.whole();
  }

  // ---- 写真の下の道具 ----------------------------------------------------
  private paintTools(): void {
    const { area, board, tools, say, relief } = this;
    if (!area) return;
    const focus = (document.activeElement as HTMLElement | null)?.dataset.keep;
    const group = (...buttons: HTMLElement[]) => { const one = make('div', '', 'count-group'); one.setAttribute('role', 'group'); one.append(...buttons); return one; };
    const act = (words: string, keep: string, run: () => void, on?: boolean, able = true, label = '') => {
      const one = button(words, run);
      one.dataset.keep = keep;
      if (on !== undefined) one.setAttribute('aria-pressed', String(on));
      if (label) one.setAttribute('aria-label', label);
      one.disabled = !able;
      return one;
    };
    const turn = (moving: boolean) => () => { board.moving = moving; this.paintTools(); };
    const view = (height: boolean) => () => { this.relief = height; this.paintTools(); void this.showPicture(); };
    board.root.classList.toggle('relief', relief);
    tools.replaceChildren(
      group(act('印を付ける', 'mark', turn(false), !board.moving), act('写真を動かす', 'move', turn(true), board.moving)),
      ...(area.relief ? [group(act('写真', 'photo', view(false), !relief), act('高さの図', 'relief', view(true), relief))] : []),
      group(act('−', 'out', () => board.zoomBy(1 / 1.5), undefined, board.zoomed, '縮小する'), act('＋', 'in', () => board.zoomBy(1.5), undefined, true, '拡大する'), act('全体', 'all', () => this.overview(), undefined, board.zoomed)),
      group(act('マスごとに見る', 'cells', () => {
        const on = board.cell < 0;
        this.overview();
        if (on) board.enter(this.nextCell(-1));
      }, board.cell >= 0)),
      group(act('一つ戻す', 'undo', () => board.undo(), undefined, board.canUndo)),
    );
    // 選んだ印か、いまのマスの案内
    const { chosen, cell } = board;
    if (chosen) {
      const [, , d, skip] = chosen;
      const state = skip ? '数えない印' : cellAt(chosen[0], chosen[1], area.side) < 0 ? '真ん中が枠の外なので、数えない' : d < this.limit ? `${kmText(this.limit)} より小さいので、数えない` : this.within(chosen) ? '数に入る' : '見おえていないマスなので、数えない';
      const words = make('p');
      words.append(make('b', `直径 ${sizeText(d)}`), ` ${state}`);
      say.replaceChildren(words, group(
        act('−', 'small', () => board.grow(1 / 1.04), undefined, true, '円を小さくする'), act('＋', 'big', () => board.grow(1.04), undefined, true, '円を大きくする'),
        act(skip ? '数える印に戻す' : '数えない印にする', 'skip', () => board.change([chosen[0], chosen[1], d, skip ? 0 : 1])), act('消す', 'erase', () => board.erase()),
      ));
    } else if (this.sought && this.opened) {
      const [{ length }, at] = [this.lost, this.lost.indexOf(this.sought)];
      say.replaceChildren(make('p', at < 0 ? `合いました。見落としは、残り${length}個です。` : `見落とし ${at + 1} / ${length} ┆ 直径 ${sizeText(this.sought[2])}`), group(
        act('前へ', 'before', () => this.seek(-1), undefined, length > 0), act('次へ', 'next', () => this.seek(1), undefined, length > 0), act('終わる', 'done', () => this.overview()),
      ));
    } else if (cell >= 0) {
      const next = () => {
        board.seen |= 1 << cell;
        if (board.seen === ALL) board.whole();
        else board.enter(this.nextCell(cell));
        this.keep();
      };
      say.replaceChildren(make('p', `マス ${cell + 1} / ${CELLS * CELLS}${board.seen & (1 << cell) ? '(見おえた)' : ''}`), group(act('前へ', 'before', () => board.enter((cell + CELLS * CELLS - 1) % (CELLS * CELLS))), act('見おえた。次へ', 'next', next)));
    } else {
      const words = make('p', board.marks.length ? '' : HINT);
      if (board.marks.length) words.append(`数に入った印 ${this.count(this.limit)}個 ┆ `, make('b', ageWords(this.age(MODELS[area.at][this.model], this.limit))[0]));
      say.replaceChildren(words);
    }
    if (focus) this.root.querySelector<HTMLButtonElement>(`:is(.count-tools, .count-say) [data-keep="${focus}"]:not(:disabled)`)?.focus({ preventScroll: true });
  }

  // cell の次の、まだ見おえていないマス
  private nextCell(cell: number): number {
    const all = CELLS * CELLS;
    for (let i = 1; i <= all; i++) if (!(this.board.seen & (1 << ((cell + i) % all)))) return (cell + i) % all;
    return 0;
  }

  // ---- 保存 --------------------------------------------------------------
  private csv(area: Area): string {
    const { ground, limit } = this;
    const models = MODELS[area.at];
    const short = (t: number | null) => (t === null ? '' : Number((10 * t).toPrecision(4)));
    return toCsv([
      ['クレーターの数え上げ', area.patch?.title ?? '好きな所'], ['天体', BODIES[area.at].name], ['場所', nameOf(area)], ['真ん中の緯度', area.lat], ['真ん中の東経', area.lon], ['枠の1辺(km)', area.side],
      ['図法', 'ランベルト正積方位図法。上が北'], ['数えた面積(km²)', ground], ['印', this.borrowed ? '見本の印' : '自分の印'], [],
      ['数える大きさ(km 以上)', '個数', '個数の誤差', '密度(100万 km² あたり)', '密度の誤差', ...models.flatMap(({ name }) => [`年齢(億年) ${name}`, '幅の下の端', '幅の上の端'])],
      ...area.sizes.map((d) => {
        const n = this.count(d);
        return [d, n, Number(Math.sqrt(n).toFixed(2)), Number(perMillion(n, ground).toPrecision(4)), Number(perMillion(Math.sqrt(n), ground).toPrecision(4)),
          ...models.flatMap((model) => { const { mid, low, high } = estimate(model, n, ground, d); return [short(mid), short(mid === null ? null : low), short(high)]; })];
      }), [],
      ['番号', '東へ(km)', '北へ(km)', '緯度', '東経', '直径(km)', '扱い'],
      ...this.data.map((mark, i) => {
        const [x, y, d, skip] = mark;
        const { lat, lon } = spotOn(area, x, y);
        return [i + 1, x, y, Number(lat.toFixed(4)), Number(lon.toFixed(4)), d, skip ? '数えない印' : !this.within(mark) ? '範囲の外' : d < limit ? `${limit} km より小さい` : '数えた'];
      }), [],
      ...this.known.map(({ what, text }) => ['公表されている値', what, text.replaceAll(',', '')]),
      ...[...new Set<SourceKey>(['tool', ...this.known.map(({ from }) => from)])].map((key) => ['出典', ...SOURCES[key]]), ['図の提供', creditOf(area)],
    ]);
  }

  // 研究で使われる道具 Craterstats が読める形
  private diam(area: Area): string {
    const rows = this.data.filter((mark) => !mark[3] && this.within(mark)).map(([x, y, d]) => {
      const { lat, lon } = spotOn(area, x, y);
      return `${d}\t1\t${lon.toFixed(4)}\t${lat.toFixed(4)}`;
    });
    return [`# Cosmo Liner crater count: ${area.key}`, '# diameter (km), fraction, longitude (east), latitude', `area = ${this.ground}`, 'crater = {diameter, fraction, lon, lat', ...rows, '}', ''].join('\n');
  }
}

const ones = (bits: number): number => [...bits.toString(2)].filter((bit) => bit === '1').length;
async function fetchImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  image.alt = '';
  await image.decode();
  return image;
}
