import type { Clock } from '../sky/almanac';
import { ALL, FACTS, LIGHT_AU, MOON_FACTS, distanceText, factText, factsCsv, lightText, moonFactsCsv, sightsAt, sightsCsv } from '../sky/almanac';
import type { Fact } from '../sky/almanac';
import { AU_KM, BODIES, MOONS, PLANETS, SYSTEMS, homeOf, isSatellite } from '../sky/bodies';
import type { BodyKind, PlanetKind, SatelliteKind } from '../sky/bodies';
import { loadCrafts } from '../sky/crafts';
import { loadRocks } from '../sky/rocks';
import type { Mission } from '../sky/missions';
import { FIRST_DATE, LAST_DATE, monthOf, orbitOf, orbitPath, planetAt } from '../sky/orbits';
import { tracksCsv } from '../sky/phenomena';
import { loadSky, magnitudeText } from '../sky/stars';
import type { Sky } from '../sky/stars';
import type { Spot } from '../world/charted';
import type { CraftChart } from './craftchart';
import type { FieldChart } from './fieldchart';
import { COLORS, Labels, draw, make } from './figure';
import { InsideChart } from './insidechart';
import { MoonChart } from './moonchart';
import type { LabChart } from './labchart';
import type { Ground, RockChart } from './rockchart';
import { saveCsv } from './save';
import type { SeasonChart } from './seasonchart';
import type { SkyChart, View } from './skychart';
import type { Stage } from './task';

// ============================================================
// 太陽系の地図(FR-71)。その日の惑星の並びを北から見下ろし、行き先を選ぶ。
// 衛星の位置(FR-78、moonchart.ts)、内部のつくり(FR-79、insidechart.ts)、磁場(FR-80、fieldchart.ts)、探査の歴史(FR-81、craftchart.ts)、地質(FR-82、rockchart.ts)、季節(FR-83、seasonchart.ts)、地球から見た姿(FR-88、skychart.ts)、惑星や衛星を比べる表(FR-73)も、ここで見る
// ============================================================

type Scale = 'even' | 'true' | 'inner';
const SCALES: Record<Scale, (au: number) => number> = { // 太陽からの距離を、図の半径に対する割合に直す
  even: (au) => (au / 31) ** 0.42,
  true: (au) => au / 31,
  inner: (au) => au / 1.72,
};
const RIM = 15; // 選んだ印の輪の半径(px)
const NAKED = 6.5; // 暗い空で、肉眼で見える限りの明るさ(等級)
const DOTS: Record<PlanetKind, number> = { mercury: 4, venus: 5, earth: 5, mars: 4.5, jupiter: 8, saturn: 7.5, uranus: 6.5, neptune: 6.5 };

// 着いたら見せるもの。内部なら切り開き、磁場なら磁力線を描き、探査なら探査機の印を、地質なら地質図を、季節なら日当たりの地図を出す
export type Opening = 'inside' | 'field' | 'craft' | 'rock' | 'season' | null;

// 初めて開くときに読み込む図。図の部品は重く、ふだんの飛行には要らない
interface Late {
  field: FieldChart;
  craft: CraftChart;
  rock: RockChart;
  season: SeasonChart;
  lab: LabChart;
  sky: SkyChart;
}
const LATE: Record<keyof Late, readonly [what: string, tab: string]> = {
  field: ['磁場の図', '磁場'], craft: ['探査機の記録', '探査'], rock: ['地質の記録', '地質'], season: ['季節の図', '季節'], lab: ['実習', '実習'], sky: ['空の図', '空での動き'],
};

interface Callbacks {
  onVisit(kind: BodyKind, open: Opening, one?: Mission): void; // one は、降りた所を見下ろす探査機
  onRocks(kind: BodyKind, ground: Ground): void; // 地質図を見せる
  onSun(kind: BodyKind, spot: Spot | null): void; // 日当たりの地図を見せる。spot は、見下ろす所
  onTrail(kind: BodyKind): void; // 見どころをめぐる
  onShow(open: boolean): void;
  stage: Stage; // 実習で、景色を見て測る
}

export class Chart {
  private readonly panel = document.getElementById('chart')!;
  private readonly map = document.getElementById('chart-map') as unknown as SVGSVGElement;
  private readonly list = document.getElementById('chart-list')!;
  private readonly go = document.getElementById('chart-go') as HTMLButtonElement;
  private readonly trail = document.getElementById('chart-trail')!;
  private readonly note = document.getElementById('chart-note')!;
  private readonly kin = document.getElementById('chart-kin')!; // 選んだ惑星の衛星
  private readonly day = document.getElementById('chart-date') as HTMLInputElement;
  private readonly hour = document.getElementById('chart-hour') as HTMLInputElement;
  private readonly rates = [...document.querySelectorAll<HTMLButtonElement>('#chart-rates button')];
  private readonly scales = [...document.querySelectorAll<HTMLButtonElement>('#chart-scales button')];
  private readonly tabs = [...document.querySelectorAll<HTMLButtonElement>('#chart-tabs button')];
  private readonly views = [...document.querySelectorAll<HTMLButtonElement>('#chart-views button')];
  private readonly marks = new Map<PlanetKind, SVGElement>();
  private readonly labels = new Labels<PlanetKind | 'sun'>();
  private readonly moons: MoonChart;
  private readonly inside: InsideChart;
  private readonly late: Partial<Late> = {};
  private one: Mission | null = null; // 開いたら選んでおく探査機
  private lab: string | null = null;  // 開いたら選んでおく実習か、その天体
  private tab = 'now'; // now: 惑星の位置、moons: 衛星の位置、season: 季節、rock: 地質、inside: 内部、field: 磁場、craft: 探査、facts: 比較、lab: 実習、sky: 惑星のうち、地球から見た姿
  private view = ''; // 「惑星」の図。'' は並び。ほかは、地球から見た姿
  private link = ''; // 開いたら従う、地球から見た姿へのリンク
  private scale: Scale = 'even';
  private chosen: BodyKind = 'jupiter';
  private aim: BodyKind = 'jupiter'; // 開いたときに選んでおく行き先
  private picked = false;            // 開いてから、天体を選んだか
  private here: BodyKind | null = null;
  private drawn = NaN; // 図に描いてある日時
  private listed = 0;  // 表を書き直すまでの時間
  private owed = false; // 表が、図の日時より遅れているか
  private half = 160;  // 図の半分の大きさ(px)
  private sky: Sky | null = null; // 惑星が見える星座を調べるのに使う
  private returnTo: HTMLElement | null = null;

  constructor(private readonly clock: Clock, private readonly cb: Callbacks) {
    const press = (id: string, run: () => void) => document.getElementById(id)!.addEventListener('click', run);
    press('chart-close', () => this.show(false));
    press('chart-today', () => this.jump(Date.now()));
    press('chart-sights-csv', () => saveCsv(`cosmoliner-planets-${this.stamp}.csv`, sightsCsv(this.clock.date, this.sky)));
    press('chart-facts-csv', () => saveCsv('cosmoliner-facts.csv', factsCsv()));
    press('chart-moon-facts-csv', () => saveCsv('cosmoliner-moons.csv', moonFactsCsv()));
    press('moons-csv', () => saveCsv(`cosmoliner-${this.moons.planet}-moons-${this.stamp}.csv`, tracksCsv(this.moons.planet, this.clock.date)));
    this.moons = new MoonChart(clock, this.pick, this.jump, () => { this.listed = 0; this.drawn = NaN; });
    this.inside = new InsideChart(this.pick, (kind) => this.leave(kind, 'inside'));
    this.go.addEventListener('click', () => {
      // 衛星の図は、光が届くまでの時間だけ前の姿。訪ねたときに同じ姿を見られるよう、時刻をそろえる
      if (this.tab === 'moons') this.clock.set(this.moons.sighting.seen);
      this.leave(this.chosen, null);
    });
    this.trail.addEventListener('click', () => { this.show(false); this.cb.onTrail(this.chosen); });
    this.day.min = new Date(FIRST_DATE).toISOString().slice(0, 10);
    this.day.max = new Date(LAST_DATE).toISOString().slice(0, 10);
    for (const input of [this.day, this.hour]) input.addEventListener('change', () => {
      const at = Date.parse(`${this.day.value}T${this.hour.value || '12:00'}Z`);
      this.jump(Number.isFinite(at) ? this.seen?.instant(at) ?? at : this.clock.date);
    });
    for (const button of this.rates) button.addEventListener('click', () => this.play(Number(button.dataset.days)));
    for (const button of this.scales) button.addEventListener('click', () => { this.scale = button.dataset.scale as Scale; this.build(); });
    for (const button of this.tabs) button.addEventListener('click', () => this.turnTo(this.view && button.dataset.tab === 'now' ? 'sky' : button.dataset.tab!));
    for (const button of this.views) button.addEventListener('click', () => this.face(button.dataset.view!));
    window.addEventListener('resize', () => { if (this.open) this.build(); });
    this.compare();
    this.turnTo('now');
  }

  private readonly jump = (date: number): void => {
    this.clock.set(date);
    this.play(0);
  };

  private leave(kind: BodyKind, open: Opening, one?: Mission): void {
    this.show(false);
    this.cb.onVisit(kind, open, one);
  }

  // 図の部品と記録を読み込む。戻り値は、図の組み立て方
  private readonly parts: Record<keyof Late, () => Promise<() => void>> = {
    field: async () => {
      const { FieldChart } = await import('./fieldchart');
      return () => { this.late.field = new FieldChart(this.clock, this.pick, (kind, field) => this.leave(kind, field ? 'field' : null)); };
    },
    craft: async () => {
      const [{ CraftChart }] = await Promise.all([import('./craftchart'), loadCrafts()]);
      return () => { this.late.craft = new CraftChart(this.pick, (kind, sited, one) => this.leave(kind, sited ? 'craft' : null, one)); };
    },
    rock: async () => {
      const [{ RockChart }] = await Promise.all([import('./rockchart'), loadRocks()]);
      return () => {
        this.late.rock = new RockChart(this.pick, (kind, ground) => {
          if (!ground) return this.leave(kind, null);
          this.show(false);
          this.cb.onRocks(kind, ground);
        });
      };
    },
    season: async () => {
      const { SeasonChart } = await import('./seasonchart');
      return () => { this.late.season = new SeasonChart(this.clock, this.pick, (kind, spot) => { this.show(false); this.cb.onSun(kind, spot); }); };
    },
    sky: async () => {
      const { SkyChart } = await import('./skychart');
      return () => { this.late.sky = new SkyChart(this.panel.querySelector('.chart-sky')!, this.clock, this.pick, (kind) => this.leave(kind, null), this.jump); };
    },
    lab: async () => {
      const { LabChart } = await import('./labchart');
      const { stage } = this.cb;
      return () => {
        this.late.lab = new LabChart({
          ...stage,
          probe: () => ({ ...stage.probe(), date: this.clock.date, tab: this.open ? this.tab : null, year: this.late.season?.state ?? null }),
          shift: (date) => (this.open ? this.clock.set(date) : stage.shift(date)),
          look: (tab, kind) => this.showOn(tab, kind, stage.probe().here),
          back: () => this.show(false),
          note: (id) => this.showLab(id, stage.probe().here),
          hold: (still) => { this.clock.still = still; },
        });
        this.late.lab.place(this.open);
      };
    },
  };
  private async load(tab: keyof Late): Promise<void> {
    const part = this.panel.querySelector(`.chart-${tab}`)!;
    const wait = part.querySelector('.wait')!; // 読み込んだあとは、図の読み取りなどに使うものもある
    wait.textContent = '読み込んでいます…';
    try {
      const build = await this.parts[tab]();
      if (this.late[tab]) return; // 続けて2度押した
      wait.textContent = '';
      build();
      part.classList.add('ready');
      if (this.open && this.tab === tab) this.choose(this.chosen);
    } catch (error) {
      const [what, name] = LATE[tab];
      console.warn(`${what}を読み込めませんでした`, error);
      wait.textContent = `${what}を読み込めませんでした。通信を確かめて、もう一度「${name}」を選ぶか、ページを開き直してください`;
    }
  }

  get open(): boolean {
    return !this.panel.classList.contains('hidden');
  }

  private get stamp(): string {
    return new Date(this.clock.date).toISOString().slice(0, 10);
  }

  // here は、いまいる天体。ロビーでは null
  show(open: boolean, here: BodyKind | null = this.here): void {
    if (open === this.open) return;
    this.here = here;
    this.panel.classList.toggle('hidden', !open);
    this.panel.inert = !open;
    document.body.classList.toggle('charting', open);
    this.late.lab?.place(open);
    if (open) {
      this.play(0);
      loadSky().then((sky) => { this.sky = sky; this.drawn = NaN; this.listed = 0; }, (error) => console.warn('星のデータを読み込めませんでした', error));
      if (this.chosen === here) this.chosen = here === 'jupiter' ? 'saturn' : 'jupiter';
      this.aim = this.chosen;
      this.picked = false;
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

  // kind の図を開く。one は、選んでおく探査機
  showOn(tab: NonNullable<Opening> | 'now' | 'moons', kind: BodyKind, here: BodyKind | null, one: Mission | null = null): void {
    this.show(true, here);
    this.chosen = kind;
    this.picked = true;
    this.one = one;
    this.turnTo(tab);
  }

  // 実習のノートを開く。key は、題の名前か天体。null なら、前に見ていた題
  showLab(key: string | null, here: BodyKind | null): void {
    this.lab = key;
    this.show(true, here);
    this.turnTo('lab');
  }

  // 地球から見た姿を開く。link は「天体,図,日時,場所」(skychart.ts)
  showSky(link: string, here: BodyKind | null): void {
    this.link = link;
    this.show(true, here);
    this.face(/disc|night/.exec(link)?.[0] ?? 'path');
  }
  private face(view: string): void {
    this.view = view;
    this.turnTo(view ? 'sky' : 'now');
  }
  // 地球から見た姿を見せているなら、その図
  private get seen(): SkyChart | undefined {
    return this.tab === 'sky' ? this.late.sky : undefined;
  }

  // 途中の実習をやめる。記録は残る
  quit(): void {
    this.late.lab?.quit();
  }

  update(dt: number): void {
    this.late.lab?.update(dt);
    if (!this.open) return;
    this.listed -= dt;
    const { date, rate } = this.clock;
    const same = date === this.drawn || (rate === 1 && date - this.drawn < 60000 && date > this.drawn);
    if (!same || (this.owed && this.listed <= 0)) this.redraw();
  }

  private redraw(): void {
    const { clock: { date }, seen } = this;
    this.drawn = date;
    const words = new Date(seen?.local(date) ?? date).toISOString(); // 地球から見た姿では、見る場所の時刻
    if (document.activeElement !== this.day) this.day.value = words.slice(0, 10);
    if (document.activeElement !== this.hour) this.hour.value = words.slice(11, 16);
    const listing = this.listed <= 0; // 表は、読めるようにゆっくり書き換える
    if (listing) this.listed = 0.2;
    this.owed = !listing;
    if (this.tab === 'now') this.place(listing);
    seen?.place(listing);
    if (this.tab === 'moons') {
      this.moons.place(this.chosen, listing);
      if (listing) this.note.textContent = this.moons.note(this.chosen);
    }
  }

  // 1秒に何日進めるか。0なら、実際の時間のとおり
  private play(days: number): void {
    this.clock.rate = days ? days * 86400 : 1;
    for (const button of this.rates) button.setAttribute('aria-pressed', String(Number(button.dataset.days) === days));
    this.listed = 0;
    this.drawn = NaN;
  }

  private turnTo(tab: string): void {
    this.tab = this.panel.dataset.tab = tab;
    if (tab === 'now') this.view = '';
    for (const button of this.tabs) button.setAttribute('aria-pressed', String(button.dataset.tab === (tab === 'sky' ? 'now' : tab)));
    for (const button of this.views) button.setAttribute('aria-pressed', String(button.dataset.view === this.view));
    if (!this.open) return;
    // 調べる図では、いまいる天体から見せる。行き先を選ぶ図では、ほかの天体を選んでおく
    if (!this.picked && this.here) this.chosen = ['now', 'moons', 'facts', 'sky'].includes(tab) ? this.aim : this.here;
    if (tab in LATE && !this.late[tab as keyof Late]) this.load(tab as keyof Late);
    if (this.rates.some((button) => button.getAttribute('aria-pressed') === 'true' && !button.offsetWidth)) this.play(0); // この図にはない速さだった
    this.build();
  }

  // 人が天体を選んだとき
  private readonly pick = (kind: BodyKind): void => {
    this.picked = true;
    this.choose(kind);
  };

  private choose(kind: BodyKind): void {
    const planet = homeOf(kind);
    const moved = this.tab === 'moons' && planet !== this.moons.planet;
    this.chosen = kind;
    for (const [other, mark] of this.marks) {
      mark.classList.toggle('chosen', other === planet);
      this.labels.widen(other, other === planet ? RIM : DOTS[other]);
    }
    this.kin.replaceChildren(...SYSTEMS[planet].map((moon) => {
      const button = make('button', BODIES[moon].name);
      button.setAttribute('aria-pressed', String(moon === kind));
      button.addEventListener('click', () => this.pick(moon));
      return button;
    }));
    this.moons.face(kind);
    if (moved) this.moons.build(this.size);
    this.go.textContent = kind === this.here ? `${BODIES[kind].name}にいます` : `${BODIES[kind].name}へ行く`;
    this.go.disabled = kind === this.here;
    this.trail.classList.toggle('hidden', kind !== planet && kind !== 'moon');
    const { field, craft, rock, season, lab } = this.late;
    if (this.tab === 'inside') this.inside.show(kind, kind === this.here);
    if (this.tab === 'field') field?.show(kind, this.here);
    if (this.tab === 'craft' && craft) {
      craft.show(kind, this.here, this.one);
      this.one = null;
    }
    if (this.tab === 'rock') rock?.show(kind, this.here);
    if (this.tab === 'season') season?.show(kind, this.here);
    if (this.seen) {
      const { link } = this;
      this.link = '';
      this.seen.show(kind, this.here, this.view as View, link);
    }
    if (this.tab === 'lab' && lab) {
      lab.show(this.lab);
      this.lab = null;
    }
    this.listed = 0;
    this.drawn = NaN;
  }

  // 図の大きさ(px)
  private get size(): number {
    const room = (this.tab === 'moons' ? document.getElementById('moons-map')! : this.map).parentElement!.clientWidth;
    return Math.max(230, Math.min(room, 560, window.innerHeight - 190 - (window.innerWidth < 760 ? 110 : 0) - (this.tab === 'moons' ? 108 : 0)));
  }

  private build(): void {
    if (this.tab === 'now') this.buildPlanets();
    if (this.tab === 'moons') {
      if (!isSatellite(this.chosen) && homeOf(this.chosen) !== this.moons.planet) this.choose(this.moons.planet);
      this.moons.build(this.size);
    }
    this.choose(this.chosen);
    this.redraw();
  }

  // 惑星の図の枠・軌道・名前を作り直す
  private buildPlanets(): void {
    const { map, size } = this;
    for (const button of this.scales) button.setAttribute('aria-pressed', String(button.dataset.scale === this.scale));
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
    const sun = this.scale === 'inner' ? 9 : 6;
    draw('circle', { r: sun, class: 'sun' }, map);
    this.labels.add('sun', this.scale === 'true' ? '太陽と内側の惑星' : '太陽', this.scale === 'true' ? 12 : sun, map, 'sun-name');
    for (const kind of seen) {
      const mark = draw('g', { class: 'planet', tabindex: 0, role: 'button', 'aria-label': BODIES[kind].name }, map);
      const small = this.scale === 'true' && PLANETS.indexOf(kind) < 4;
      draw('circle', { r: RIM, class: 'touch' }, mark);
      draw('circle', { r: small ? 2.5 : DOTS[kind], fill: COLORS[kind] }, mark);
      if (!small) this.labels.add(kind, BODIES[kind].name, DOTS[kind], mark);
      mark.addEventListener('click', () => this.pick(kind));
      mark.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.pick(kind); });
      this.marks.set(kind, mark);
    }
  }

  // 惑星をその日時の位置へ動かす
  private place(listing: boolean): void {
    const { date } = this.clock;
    for (const [kind, mark] of this.marks) {
      const v = planetAt(kind, date);
      const r = Math.hypot(v.x, v.y);
      const k = ((this.half - 16) * SCALES[this.scale](r)) / r;
      mark.setAttribute('transform', `translate(${(v.x * k).toFixed(1)} ${(-v.y * k).toFixed(1)})`);
      this.labels.move(kind, v.x * k, -v.y * k);
    }
    this.labels.arrange(this.half);
    if (!listing) return;
    const sights = sightsAt(date);
    const chosen = this.chosen === 'moon' ? 'moon' : homeOf(this.chosen);
    this.list.replaceChildren(...sights.map(({ kind, sun, earth }) => {
      const row = make('tr', '', kind === chosen ? 'chosen' : '');
      const name = make('th');
      const button = make('button', BODIES[kind].name);
      button.style.setProperty('--dot', COLORS[kind]);
      name.append(button);
      row.append(name, make('td', distanceText(sun * AU_KM)), make('td', earth === null ? '─' : distanceText(earth * AU_KM)), make('td', earth === null ? '─' : lightText(earth * LIGHT_AU)));
      row.addEventListener('click', () => this.pick(kind));
      return row;
    }));
    if (isSatellite(this.chosen)) {
      this.note.textContent = this.aboutMoon(this.chosen);
      return;
    }
    const { earth, size, apart, lit, way, magnitude } = sights.find(({ kind }) => kind === chosen)!;
    const gap = Math.abs(apart);
    const where = gap < 12 ? '太陽に近くて見えない' : gap > 150 ? 'ほぼ一晩中、空にある' : `${gap < 50 ? (apart > 0 ? '夕方' : '明け方') : apart > 0 ? '夜の前半' : '夜の後半'}の空にある`;
    const bright = magnitude === null ? '' : `${magnitudeText(magnitude)}${magnitude > NAKED ? '(肉眼では見えない)' : ''}、`;
    this.note.textContent = earth === null ? '地球から見た、ほかの天体の様子を下の表に出しています。'
      : `地球から見ると${this.sky ? `${this.sky.at(way).name}にあり` : ''}、${bright}直径 ${size >= 100 ? (size / 60).toFixed(1) + '分角' : size.toFixed(1) + '秒角'}、${Math.round(lit * 100)}%が光る。太陽から ${Math.abs(apart).toFixed(0)}°${apart > 0 ? '東' : '西'}で、${where}。`;
  }

  private aboutMoon(kind: SatelliteKind): string {
    const home = BODIES[homeOf(kind)].name;
    return `${home}の衛星です。平均の半径は${distanceText(BODIES[kind].mean)}、${home}の中心から平均${distanceText(orbitOf(kind))}の所を、${monthOf(kind).toFixed(monthOf(kind) < 10 ? 2 : 1)}日でひとめぐりします。地球から見た位置は、「衛星」で調べられます。`;
  }

  // 比べる表と、同じ縮尺の大きさくらべ
  private compare(): void {
    const fill = <K extends BodyKind>(id: string, kinds: readonly K[], facts: readonly Fact<K>[]) => {
      const head = make('tr');
      head.append(make('th'), ...kinds.map((kind) => make('th', BODIES[kind].name)));
      document.getElementById(id)!.append(head, ...facts.map((fact) => {
        const row = make('tr');
        const title = make('th', fact.title);
        if (fact.unit) title.append(make('small', fact.unit));
        const words = kinds.every((kind) => typeof fact.value(kind) !== 'number');
        row.append(title, ...kinds.map((kind) => make('td', factText(fact, kind), words ? 'words' : '')));
        return row;
      }));
    };
    fill('chart-facts', ALL, FACTS);
    fill('chart-moon-facts', MOONS, MOON_FACTS);
    const sizes = document.getElementById('chart-sizes')!;
    const unit = 78 / BODIES.jupiter.equator;
    let x = 8;
    for (const kind of ALL) {
      const r = BODIES[kind].equator * unit;
      const wide = Math.max(2 * r * (kind === 'saturn' ? 2.27 : 1), 34);
      const cx = x + wide / 2;
      const flat = BODIES[kind].polar / BODIES[kind].equator;
      if (kind === 'saturn') draw('ellipse', { cx, cy: 90, rx: r * 1.93, ry: r * 0.5, class: 'ring', 'stroke-width': r * 0.62 }, sizes);
      draw('ellipse', { cx, cy: 90, rx: Math.max(r, 0.8), ry: Math.max(r * flat, 0.8), fill: COLORS[kind] }, sizes);
      draw('text', { x: cx, y: 188 }, sizes).textContent = BODIES[kind].name;
      x += wide + 8;
    }
    sizes.setAttribute('viewBox', `0 0 ${x.toFixed(0)} 196`);
  }
}
