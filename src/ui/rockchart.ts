import { rockTitle } from '../rockcards';
import { BODIES, PLANETS, SYSTEMS } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import { placeAt, placesOf } from '../sky/names';
import type { Place } from '../sky/names';
import { fetchIds } from '../sky/rocks';
import type { Ids, Rocky } from '../sky/rocks';
import {
  AGES, AGE_SOURCES, EARTH_ERAS, EARTH_PERIODS, SHEETS, WAYS, ageText, agesCsv, agesOf, belongs, colorOf, eraColor, eraText, keyedOf, lackOf, periods, periodsCsv, shareText, sheetOf, storyOf, unitsCsv, yearsText,
} from '../sky/strata';
import type { Age, Sheet, Stage, Unit } from '../sky/strata';
import type { Keyed, Spot } from '../world/charted';
import { draw, linked, make, wideOf } from './figure';
import { saveCsv } from './save';
import { spotText, titleOf } from './words';

// ============================================================
// 太陽系の地図の「地質」(FR-82)。選んだ天体の、平らに広げた地質図・土地の広さ・一覧と、
// 時代の区切りや、地面の年齢の見積もりがある天体を、同じ目盛りに並べた年表を出す。
// 地質の表(sky/strata.ts)と一緒に、初めて開くときに読み込む(chart.ts)
// ============================================================

// 天体の上で見せる地質図。item は、塗る仲間か時代の番号(null なら全部)、spot は、見下ろす所
export interface Ground {
  by: Keyed['by'];
  item: number | null;
  spot: Spot | null;
  name: string; // spot の土地の名前
}

const FIRST = 4.567; // 年表の左の端。太陽系ができたころ(10億年前)
const LAST = 0.001;  // 新しい時代を広げた年表の、右の端
const SIDE = 86;     // 年表の左の、天体の名前の幅(px)
const LANE = 14;     // 年表の1段の高さ(px)
const LEAST = 22;    // 1つの天体の行の、いちばん低い高さ(px)
const NEAR = 30;     // 帯から、これより離れた所をたたいたら、読まない(px)
const SHARP = 1400;  // 地図の画像の、横の画素数の上限
const NAMES = 16;    // 地図に書く地名の数の上限
const [GUESS, KNOWN] = ['#86a9ea', '#ffd27f']; // クレーターの数から見積もった年齢と、岩の年齢を測った値
const [BLANK, FAINT] = [[13, 20, 36], [44, 55, 80]]; // 地質図のない所と、選ばれていない土地の色
const HINT = '地図をさわると、そこが、いつ、どうやってできた土地かを読めます';

// 太陽に近い順に、衛星は惑星のあとに並べる
const ORDER: readonly BodyKind[] = PLANETS.flatMap((planet): BodyKind[] => [planet, ...SYSTEMS[planet]]);

// 帯に並べる時代
interface Span {
  name: string;
  latin: string;
  old: number;
  young: number;
  color: string;
}
function stripesOf(kind: BodyKind): { model: string; spans: Span[] }[] {
  if (kind === 'earth') {
    const shade = (at: number) => eraColor({ eras: EARTH_ERAS }, EARTH_ERAS.filter(({ from }) => from >= at).length - 1);
    return [EARTH_ERAS, EARTH_PERIODS].map((stages: readonly Stage[], i) => ({
      model: i ? '紀' : '代', spans: stages.map(({ name, latin, from }, k) => ({ name, latin, old: from, young: stages[k + 1]?.from ?? 0, color: shade(from) })),
    }));
  }
  const sheet = sheetOf(kind);
  if (!sheet) return [];
  const { eras, models } = sheet;
  return models.map((model, m) => ({ model, spans: eras.map(({ name, latin, from }, i) => ({ name, latin, old: from[m] ?? FIRST, young: eras[i + 1]?.from[m] ?? 0, color: eraColor(sheet, i) })) }));
}

function rangeText(old: number, young: number): string {
  const [from, to] = [yearsText(old), yearsText(young)];
  return old === 0 ? 'いま' : young === 0 ? `${from}年前〜いま` : from === to ? `約${from}年前` : `${from}〜${to}年前`;
}
// 年齢の見積もり。幅が、書く桁より狭ければ、幅は書かない
function guessText({ old, young, best }: Age): string {
  if (best === undefined) return rangeText(old, young);
  return `約${yearsText(best)}年前${yearsText(old) === yearsText(young) ? '' : `(${rangeText(old, young)})`}`;
}
// 地面の年齢の幅。時代の区切りがある天体では、全部の時代
function reachOf(kind: BodyKind): [old: number, young: number] | null {
  const ages = agesOf(kind);
  if (ages.length) return [Math.max(...ages.map(({ old }) => old)), Math.min(...ages.map(({ young }) => young))];
  return stripesOf(kind).length ? [FIRST, 0] : null;
}
function spanText(kind: BodyKind): string {
  const ages = agesOf(kind);
  if (kind === 'io') return '地面は、いまも新しく作られています';
  if (ages.length) return ages.length > 1 ? `地面の年齢は、${rangeText(...reachOf(kind)!)}` : `${ages[0].what}は、${guessText(ages[0])}`;
  if (stripesOf(kind).length) return 'どの時代の土地も残っています';
  return kind === 'deimos' ? '年齢の見積もりは、見つかりませんでした' : '固い地面がありません';
}

// 明るい地の上では、暗い字にする
const inkOn = (color: string): string => ([1, 3, 5].reduce((sum, at, i) => sum + [0.3, 0.59, 0.11][i] * parseInt(color.slice(at, at + 2), 16), 0) > 120 ? '#04121a' : '#f2fbff');
const chipOf = (color: string | null): HTMLElement => {
  const chip = make('i', '', 'chip');
  chip.style.background = color ?? '#2c3750';
  return chip;
};

// 年表に描いた、1つの時代か、1つの見積もり。位置は図の中での px
interface Bit {
  at: BodyKind;
  name: string;
  facts: string;
  left: number;
  right: number;
  y: number;
}

export class RockChart {
  private readonly panel = document.querySelector<HTMLElement>('.chart-rock')!;
  private readonly all = document.getElementById('rock-all')!;
  private readonly frame = document.getElementById('rock-map')!;
  private readonly canvas = this.frame.querySelector('canvas')!;
  private readonly plot = this.frame.querySelector('svg')!;
  private readonly reading = document.getElementById('rock-spot')!;
  private readonly shares = document.getElementById('rock-shares')!;
  private readonly go = document.getElementById('rock-go') as HTMLButtonElement;
  private readonly list = document.getElementById('rock-list')!;
  private readonly time = document.getElementById('rock-time') as unknown as SVGSVGElement;
  private readonly told = document.getElementById('rock-told')!; // 年表で読んでいる物
  private readonly bys = [...document.querySelectorAll<HTMLButtonElement>('#rock-bys button')];
  private readonly scales = [...document.querySelectorAll<HTMLButtonElement>('#rock-scales button')];
  private readonly faces = new Map<BodyKind, HTMLButtonElement>();
  private readonly rows = new Map<BodyKind, SVGElement>();
  private kind: BodyKind = 'moon';
  private here: BodyKind | null = null;
  private by: Keyed['by'] = 'rock';
  private item: number | null = null; // 選んだ仲間か時代の番号
  private unit: Unit | null = null;   // 一覧で選んだ単元
  private spot: Spot | null = null;   // 地図で選んだ所
  private grid: (Ids & { kind: Rocky }) | null = null;
  private loading: Rocky | null = null;
  private places: readonly Place[] = [];
  private even = true; // 年表を、同じ間隔の目盛りで描くか。そうでなければ、対数
  private drawn = '';  // 描いてある年表の、幅と目盛り
  private bits: Bit[] = [];
  private bit: Bit | null = null;
  private cursor: SVGElement | null = null;
  private half = 160; // 地図の幅の半分(px)

  // onPick は、天体を選んだとき。onGo は、その天体へ行くとき。ground が null なら、地質図のない天体
  constructor(private readonly onPick: (kind: BodyKind) => void, onGo: (kind: BodyKind, ground: Ground | null) => void) {
    for (const kind of ORDER) {
      const button = make('button');
      const reach = reachOf(kind);
      button.append(this.glyph(kind, reach), make('span', BODIES[kind].name));
      button.setAttribute('aria-label', `${BODIES[kind].name}。${spanText(kind)}`);
      button.addEventListener('click', () => onPick(kind));
      this.faces.set(kind, button);
    }
    this.all.replaceChildren(...this.faces.values());
    document.getElementById('rock-reading')!.textContent = '小さな帯は、地面の年齢です。左の端が46億年前、右の端がいまです。緑は時代の区切り、青は見積もり(いちばん古い土地だけの天体もあります)、黄は岩の年齢を測った値です。';
    for (const button of this.bys) button.addEventListener('click', () => { [this.by, this.item, this.unit] = [button.dataset.by as Keyed['by'], null, null]; this.chart(); });
    for (const button of this.scales) button.addEventListener('click', () => { this.even = button.dataset.scale === 'even'; this.measure(); });
    this.go.addEventListener('click', () => {
      const unit = this.spot && this.unitAt(this.spot);
      onGo(this.kind, sheetOf(this.kind) && { by: this.by, item: this.item, spot: this.spot, name: unit?.name ?? '選んだ所' });
    });
    const press = (id: string, run: () => void) => document.getElementById(id)!.addEventListener('click', run);
    press('rock-csv', () => saveCsv(`cosmoliner-geology-${this.kind}.csv`, unitsCsv([sheetOf(this.kind)!])));
    press('rock-all-csv', () => saveCsv('cosmoliner-geology.csv', unitsCsv(Object.values(SHEETS))));
    press('rock-periods-csv', () => saveCsv('cosmoliner-geologic-periods.csv', periodsCsv()));
    press('rock-ages-csv', () => saveCsv('cosmoliner-surface-ages.csv', agesCsv()));

    // 地図
    const pick = (e: PointerEvent) => {
      const { left, top } = this.plot.getBoundingClientRect();
      const [lat, lon] = [90 - ((e.clientY - top) / this.half) * 180, ((e.clientX - left) / this.half) * 180 - 180];
      if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
      const keep = e.type === 'pointerdown' || e.pointerType !== 'mouse'; // マウスでは、押した所だけを覚える
      if (keep) this.hold({ lat, lon });
      else this.read({ lat, lon });
    };
    this.plot.addEventListener('pointerdown', pick);
    this.plot.addEventListener('pointermove', pick);
    this.plot.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.read(this.spot); });
    this.plot.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: [0, -2], ArrowRight: [0, 2], ArrowUp: [2, 0], ArrowDown: [-2, 0] }[e.key];
      if (!step) return;
      e.preventDefault();
      const { lat, lon } = this.spot ?? { lat: 0, lon: 0 };
      this.hold({ lat: Math.min(90, Math.max(-90, lat + step[0])), lon: ((lon + step[1] + 540) % 360) - 180 });
    });

    // 年表
    const over = (e: MouseEvent): Bit | null => {
      const { left, top } = this.time.getBoundingClientRect();
      return this.nearest(e.clientX - left, e.clientY - top);
    };
    this.time.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') this.point(over(e) ?? this.bit); });
    this.time.addEventListener('pointerleave', () => this.point(this.bit));
    this.time.addEventListener('click', (e) => {
      const bit = over(e);
      const at = bit?.at ?? [...this.rows].find(([, row]) => { const { top, bottom } = row.querySelector('.back')!.getBoundingClientRect(); return e.clientY >= top && e.clientY <= bottom; })?.[0];
      if (!at) return;
      this.bit = bit;
      if (at !== this.kind) {
        const { top } = this.time.getBoundingClientRect();
        onPick(at); // show が呼ばれて、全部を描き直す
        this.panel.closest('.panel')!.scrollTop += this.time.getBoundingClientRect().top - top; // 上の説明の長さが変わっても、さわった行を動かさない
      }
      this.point(bit);
    });
    this.time.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const kinds = [...this.rows.keys()];
      const turn = (i: number, count: number) => (i < 0 ? (step > 0 ? 0 : count - 1) : (i + step + count) % count);
      if (/Up|Down/.test(e.key)) {
        this.bit = null;
        return onPick(kinds[turn(kinds.indexOf(this.kind), kinds.length)]);
      }
      const some = this.bits.filter(({ at }) => at === this.kind);
      if (some.length) this.point(this.bit = some[turn(this.bit ? some.indexOf(this.bit) : -1, some.length)]);
    });
    this.explain();
  }

  // kind の地質を出す。here は、いまいる天体
  show(kind: BodyKind, here: BodyKind | null): void {
    if (kind !== this.kind) {
      [this.item, this.unit, this.spot] = [null, null, null];
      if (this.bit?.at !== kind) this.bit = null;
    }
    [this.kind, this.here] = [kind, here];
    for (const [other, button] of this.faces) button.setAttribute('aria-pressed', String(other === kind));
    const face = this.faces.get(kind)!;
    if (this.all.scrollWidth > this.all.clientWidth) this.all.scrollLeft = face.offsetLeft - (this.all.clientWidth - face.offsetWidth) / 2;
    const sheet = sheetOf(kind);
    this.panel.classList.toggle('bare', !sheet);
    this.introduce(sheet);
    this.chart();
    this.measure();
    if (sheet) this.load(sheet.at);
  }

  // 年齢の幅の、小さな帯
  private glyph(kind: BodyKind, reach: [old: number, young: number] | null): SVGSVGElement {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 44 12');
    const x = (giga: number) => 44 * (1 - giga / FIRST);
    draw('rect', { class: 'base', y: 5, width: 44, height: 2 }, svg);
    if (agesOf(kind).length && reach) {
      const wide = Math.max(3, x(reach[1]) - x(reach[0]));
      draw('rect', { x: Math.min(44 - wide, x(reach[0])), y: 2, width: wide, height: 8, rx: 1.5, fill: kind === 'earth' ? KNOWN : GUESS }, svg);
    } else for (const { old, young, color } of stripesOf(kind)[0]?.spans ?? []) draw('rect', { x: x(old), y: 2, width: x(young) - x(old) + 0.3, height: 8, fill: color }, svg);
    return svg;
  }

  private introduce(sheet: Sheet | null): void {
    const { kind } = this;
    const { text, src } = storyOf(kind);
    const ages = agesOf(kind);
    const story = document.getElementById('rock-story')!;
    const solid = ages.length || kind === 'deimos';
    story.replaceChildren(text, ...(sheet ? [make('small', `${sheet.note}${sheet.gap && kind !== 'mercury' ? `色のない所は、${sheet.gap}` : ''}`)] : solid ? [make('small', lackOf(kind))] : []));
    const facts = document.getElementById('rock-facts')!; // 地質図のない天体では、年齢の見積もりを、ここに並べる
    facts.replaceChildren(...(sheet ? [] : ages).map((age) => {
      const row = make('div');
      const value = make('dd', guessText(age));
      if (age.note) value.append(make('small', age.note));
      row.append(make('dt', age.what), value);
      return row;
    }));
    document.getElementById('rock-sources')!.replaceChildren(
      ...(sheet ? [`地質図: ${sheet.by}「`, ...linked([[sheet.title, sheet.url]]), `」。縮尺は${sheet.scale}で、${sheet.from}をもとにした図です。`] : []), '出典: ', ...linked(src.map((key) => AGE_SOURCES[key])),
    );
    const moons = PLANETS.includes(kind as never) && !solid && !sheet ? SYSTEMS[kind as keyof typeof SYSTEMS] : [];
    document.getElementById('rock-kin')!.replaceChildren(...moons.map((moon) => {
      const button = make('button', BODIES[moon].name);
      button.addEventListener('click', () => this.onPick(moon));
      return button;
    }));
  }

  private label(): void {
    const { kind, here, go, spot } = this;
    const { name } = BODIES[kind];
    const sheet = sheetOf(kind);
    go.disabled = !sheet && kind === here;
    const what = this.by === 'rock' ? '地質図を見る' : '時代の図を見る';
    go.textContent = !sheet ? (kind === here ? `${name}にいます` : `${name}へ行く`) : spot ? `${name}の、選んだ所を見下ろす` : kind === here ? `いまいる${name}で、${what}` : `${name}へ行って、${what}`;
  }

  // ---- 平らに広げた地質図 ----------------------------------------------------
  private async load(kind: Rocky): Promise<void> {
    if (this.grid?.kind === kind || this.loading === kind) return;
    this.loading = kind;
    this.places = [];
    try {
      const [ids, places] = await Promise.all([fetchIds(kind, true), placesOf(kind).catch(() => [])]);
      if (this.kind !== kind) return;
      this.grid = { kind, ...ids };
      this.places = places;
      this.chart();
    } catch (error) {
      console.warn('地質図を読み込めませんでした', error);
      if (this.kind === kind) this.reading.textContent = '地質図を読み込めませんでした。通信を確かめて、もう一度選んでください';
    } finally {
      if (this.loading === kind) this.loading = null;
    }
  }

  private chart(): void {
    const sheet = sheetOf(this.kind);
    this.label();
    document.getElementById('rock-head')!.textContent = rockTitle(this.kind, sheet ? this.by : 'rock');
    if (!sheet) return;
    for (const button of this.bys) button.setAttribute('aria-pressed', String(button.dataset.by === this.by));
    const wide = Math.max(200, Math.min(this.frame.parentElement!.clientWidth, 2 * (window.innerHeight - 90))); // 背の低い画面でも、読み取りと一緒に見えるように
    this.half = wide / 2;
    this.frame.style.cssText = `width: ${wide}px; height: ${this.half}px`;
    this.paint(sheet, wide);
    this.plot.setAttribute('viewBox', `${-wide / 2} ${-wide / 4} ${wide} ${wide / 2}`);
    this.plot.setAttribute('aria-label', `${BODIES[this.kind].name}の地質図。矢印のキーで、読む場所を動かせます`);
    this.overlay(wide);
    this.weigh(sheet);
    this.tabulate(sheet);
    this.read(this.spot);
  }

  private lit(sheet: Sheet, unit: Unit): boolean {
    return this.unit ? unit === this.unit : this.item === null || belongs(sheet, unit, this.by, this.item);
  }

  // 升目の番号を色に直し、画素ごとに、まわりの升目の色を平均して塗る
  private paint(sheet: Sheet, wide: number): void {
    const { canvas, grid } = this;
    const across = 2 * Math.round(Math.min(SHARP, wide * Math.min(2, devicePixelRatio)) / 2);
    const down = across / 2;
    if (canvas.width !== across) [canvas.width, canvas.height] = [across, down];
    const c = canvas.getContext('2d')!;
    if (grid?.kind !== sheet.at) return c.clearRect(0, 0, across, down);
    const inks = [BLANK, ...sheet.units.map((unit) => {
      const color = this.lit(sheet, unit) ? colorOf(sheet, unit, this.by) : null;
      return color ? [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) : FAINT;
    })];
    const image = c.createImageData(across, down);
    const fine = Math.max(1, Math.min(4, Math.round(grid.wide / across)));
    const at = (i: number, count: number, cells: number) => Math.floor(((i + 0.5) / (count * fine)) * cells);
    const cols = Int32Array.from({ length: across * fine }, (_, i) => at(i, across, grid.wide));
    for (let y = 0, k = 0; y < down; y++) for (let x = 0; x < across; x++, k += 4) {
      let [r, g, b] = [0, 0, 0];
      for (let j = 0; j < fine; j++) {
        const row = at(y * fine + j, down, grid.tall) * grid.wide;
        for (let i = 0; i < fine; i++) {
          const ink = inks[grid.ids[row + cols[x * fine + i]]] ?? BLANK;
          r += ink[0];
          g += ink[1];
          b += ink[2];
        }
      }
      const many = fine * fine;
      image.data[k] = r / many;
      image.data[k + 1] = g / many;
      image.data[k + 2] = b / many;
      image.data[k + 3] = 255;
    }
    c.putImageData(image, 0, 0);
  }

  // 経緯線と、よく知られた地名と、選んだ所の印
  private overlay(wide: number): void {
    const { plot, places, spot } = this;
    const step = wide / 360;
    plot.replaceChildren();
    const taken: number[][] = [];
    const write = (words: string, x: number, y: number, size: number, name: string, keep: boolean) => { // (x, y) は、文字の左下
      const box = [x - 3, y - size, x + wideOf(words, size) + 3, y + 3];
      const inside = box[0] > -wide / 2 && box[2] < wide / 2 && box[1] > -wide / 4 && box[3] < wide / 4;
      if (!keep && (!inside || taken.some(([a, b, c, d]) => box[0] < c && box[2] > a && box[1] < d && box[3] > b))) return false;
      taken.push(box);
      draw('text', { class: name, x: x.toFixed(1), y: y.toFixed(1) }, plot).textContent = words;
      return true;
    };
    for (let lat = -60; lat <= 60; lat += 30) {
      draw('line', { class: 'grid', x1: -wide / 2, x2: wide / 2, y1: -lat * step, y2: -lat * step }, plot);
      write(`${Math.abs(lat)}°${lat ? (lat < 0 ? 'S' : 'N') : ''}`, 3 - wide / 2, -lat * step - 3, 9.5, 'degree', true);
    }
    for (let lon = -150; lon <= 150; lon += 30) {
      draw('line', { class: 'grid', x1: lon * step, x2: lon * step, y1: -wide / 4, y2: wide / 4 }, plot);
      const words = `${Math.abs(lon)}°${lon ? (lon < 0 ? 'W' : 'E') : ''}`;
      if (lon % 60 === 0) write(words, lon * step - wideOf(words, 9.5) / 2, 10.5 - wide / 4, 9.5, 'degree', true);
    }
    let count = 0;
    for (const { title, lat, lon } of [...places].filter(({ famous }) => famous).sort((a, b) => b.size - a.size)) {
      if (write(title, lon * step - wideOf(title, 11) / 2, 4 - lat * step, 11, 'site', false) && ++count === NAMES) break;
    }
    if (!spot) return;
    const cross = draw('g', { class: 'cross', transform: `translate(${(spot.lon * step).toFixed(1)} ${(-spot.lat * step).toFixed(1)})` }, plot);
    draw('circle', { r: 6 }, cross);
    draw('path', { d: 'M-12 0h5M7 0h5M0-12v5M0 7v5' }, cross);
  }

  private hold(spot: Spot): void {
    this.spot = spot;
    if (this.unit) { // 一覧で選んだ単元だけを塗っていたら、全部に戻す
      this.unit = null;
      return this.chart();
    }
    this.label();
    this.overlay(2 * this.half);
    this.read(spot);
  }

  private unitAt({ lat, lon }: Spot): Unit | null {
    const { grid } = this;
    if (!grid) return null;
    const at = (share: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor(share * count)));
    return sheetOf(grid.kind)!.units[grid.ids[at((90 - lat) / 180, grid.tall) * grid.wide + at((lon + 180) / 360, grid.wide)] - 1] ?? null;
  }

  // その所か、一覧で選んだ単元の、名前・時代・成り立ち
  private read(spot: Spot | null): void {
    const sheet = sheetOf(this.kind);
    if (!sheet || this.grid?.kind !== sheet.at) return void (this.reading.textContent = this.loading ? '地質図を読み込んでいます…' : this.reading.textContent);
    const unit = spot ? this.unitAt(spot) : this.unit;
    const named = spot && placeAt(this.places, spot, BODIES[sheet.at].mean, 0.03 * BODIES[sheet.at].mean);
    const where = spot ? `${named ? `${titleOf(named)}、` : ''}${spotText(spot, 1)}` : '';
    if (!unit) return this.reading.replaceChildren(...(spot ? [chipOf(null), make('b', '地質図のない所'), make('small', `${where}。${sheet.gap ?? ''}`)] : [HINT]));
    const age = ageText(sheet, unit);
    this.reading.replaceChildren(
      chipOf(colorOf(sheet, unit, this.by)), make('b', `${unit.name} ${unit.code}`), ` ${eraText(sheet, unit)}${age ? `、${age}` : ''}`,
      make('span', unit.what), make('small', `元の図での名前: ${unit.latin}。${spot ? where : `全体の${shareText(unit.area)}`}`),
    );
  }

  // 仲間か時代ごとの、広さの帯。色の凡例と、塗る土地を選ぶボタンを兼ねる
  private weigh(sheet: Sheet): void {
    const { items, chosen, note } = keyedOf(sheet, this.by, this.item);
    const most = Math.max(...items.map(({ area: [only, also] }) => only + also));
    const split = this.by === 'era' && items.some(({ area: [, also] }) => also > 0.005);
    const order = items.map((one, i) => ({ ...one, i }));
    if (this.by === 'rock') order.sort((a, b) => b.area[0] - a.area[0]);
    this.shares.replaceChildren(...order.map(({ name, color, more, area: [only, also], i }) => {
      const button = make('button');
      const words = make('span', name);
      if (this.by === 'era' && more) words.append(make('small', more));
      const bar = make('em');
      for (const [part, kin] of [[only, ''], [also, 'also']] as const) {
        const piece = make('b', '', kin);
        piece.style.width = `${(100 * part) / most}%`;
        piece.style.background = color;
        bar.append(piece);
      }
      button.append(chipOf(color), words, bar, make('span', shareText(only)));
      button.title = more;
      button.setAttribute('aria-pressed', String(i === chosen));
      button.addEventListener('click', () => { [this.item, this.unit] = [i === this.item ? null : i, null]; this.chart(); });
      return button;
    }), make('p', `${note}。`.replace('。。', '。')), ...(split && chosen === null ? [make('p', '割合は、その時代だけにできた土地の広さです。薄い帯は、ほかの時代にもまたがる土地です。')] : []));
  }

  // 単元の一覧。広い順
  private tabulate(sheet: Sheet): void {
    const units = sheet.units.filter((unit) => this.item === null || belongs(sheet, unit, this.by, this.item)).sort((a, b) => b.area - a.area);
    document.getElementById('rock-count')!.textContent = `${BODIES[sheet.at].name}の土地の一覧(${this.item === null ? '' : `「${keyedOf(sheet, this.by, this.item).items[this.item].name}」の、`}${units.length}種類)`;
    this.list.replaceChildren(...units.map((unit) => {
      const row = make('tr');
      const title = make('th');
      const button = make('button', `${unit.name} ${unit.code}`);
      button.prepend(chipOf(colorOf(sheet, unit, this.by)));
      title.append(button, make('small', unit.latin));
      const age = ageText(sheet, unit);
      const when = make('td', eraText(sheet, unit));
      if (age) when.append(make('small', age));
      row.append(title, make('td', unit.what), when, make('td', shareText(unit.area)));
      row.classList.toggle('chosen', unit === this.unit);
      row.addEventListener('click', () => { // その単元だけを塗って、地図を見せる
        [this.unit, this.spot] = [unit === this.unit ? null : unit, null];
        this.chart();
        if (this.unit) this.frame.scrollIntoView({ block: 'center' });
      });
      return row;
    }));
  }

  // ---- 年表 --------------------------------------------------------------
  private measure(): void {
    for (const button of this.scales) button.setAttribute('aria-pressed', String((button.dataset.scale === 'even') === this.even));
    const wide = Math.max(260, this.time.parentElement!.clientWidth);
    if (this.drawn !== `${wide} ${this.even}`) this.build(wide);
    for (const [at, row] of this.rows) row.classList.toggle('chosen', at === this.kind);
    this.point(this.bit);
  }

  private build(wide: number): void {
    const { time, even } = this;
    const held = this.bit;
    this.drawn = `${wide} ${even}`;
    this.bits = [];
    this.rows.clear();
    time.replaceChildren();
    const room = wide - SIDE - 8;
    const x = (giga: number) => SIDE + room * (even ? 1 - giga / FIRST : Math.log(FIRST / Math.max(giga, LAST)) / Math.log(FIRST / LAST));
    const grid = draw('g', {}, time);
    let y = 20;
    for (const at of ORDER) {
      const [stripes, ages] = [stripesOf(at), agesOf(at)];
      if (!stripes.length && !ages.length) continue;
      const row = draw('g', { class: 'row' }, time);
      const tall = Math.max(LEAST, LANE * (stripes.length + ages.length) + 6);
      draw('rect', { class: 'back', y, width: wide, height: tall, rx: 4 }, row);
      let middle = y + (tall - LANE * (stripes.length + ages.length)) / 2 + LANE / 2;
      draw('text', { class: 'body', x: 4, y: (stripes.length > 1 ? middle : y + tall / 2) + 4 }, row).textContent = BODIES[at].name;
      for (const { model, spans } of stripes) {
        if (stripes.length > 1) draw('text', { class: 'model', x: SIDE - 5, y: middle + 3.5 }, row).textContent = model.replace(/^.*?(\d{4})$/, '$1');
        for (const { name, latin, old, young, color } of spans) {
          const [left, right] = [x(old), x(young)];
          draw('rect', { x: left.toFixed(1), y: middle - 6, width: Math.max(0.5, right - left - 0.6).toFixed(1), height: 12, fill: color }, row);
          if (wideOf(name, 9.5) + 4 < right - left) draw('text', { class: 'era', x: ((left + right) / 2).toFixed(1), y: middle + 3.5, fill: inkOn(color) }, row).textContent = name;
          const when = old === FIRST && at !== 'earth' ? `約${yearsText(young)}年前より前` : `約${rangeText(old, young)}`;
          this.bits.push({ at, name: `${name}(${latin})`, facts: `${when}${stripes.length > 1 && at !== 'earth' ? `(${model}の決め方)` : ''}`, left, right, y: middle });
        }
        middle += LANE;
      }
      for (const age of ages) {
        const { old, young, best, way, what, note, src } = age;
        const [left, right] = [x(old), x(young)];
        const fill = way === 'rock' ? KNOWN : GUESS;
        const dot = best !== undefined || old === young ? x(best ?? old) : null;
        const ends = [Math.min(left, (dot ?? left) - 4), Math.max(right, (dot ?? right) + 4)];
        // 土地の名前は、帯の右か左に書く。どちらにも書けなければ、帯を途中で細くして、その上に書く
        const long = wideOf(what, 9.5) + 6;
        let [name, from] = ['land', ends[1] + 5];
        const bars = [[Math.min(left, right - 2), right, 6]];
        if (ends[1] + long >= wide) [name, from] = ['land end', ends[0] - 5];
        if (name === 'land end' && ends[0] - long < SIDE - 6) {
          const [a, b] = dot === null || dot - left < right - dot ? [dot ?? left, right] : [left, dot];
          [name, from] = ['land over', (a + b) / 2];
          bars.splice(0, 1, [left, from - long / 2, 6], [left, right, 1.5], [from + long / 2, right, 6]);
        }
        if (right - left > 0.5) for (const [a, b, thick] of bars) draw('rect', { x: a.toFixed(1), y: thick < 6 ? middle + 5 : middle - 3, width: Math.max(0, b - a).toFixed(1), height: thick, rx: thick / 2, fill }, row);
        if (dot !== null) draw('circle', { class: 'best', cx: dot.toFixed(1), cy: middle, r: 3.6, stroke: fill }, row);
        draw('text', { class: name, x: from.toFixed(1), y: middle + 3.5 }, row).textContent = what;
        this.bits.push({ at, name: what, facts: `${guessText(age)}。${WAYS[way]}。${note ?? ''}出典: ${AGE_SOURCES[src][0]}`, left: ends[0], right: ends[1], y: middle });
        middle += LANE;
      }
      this.rows.set(at, row);
      y += tall + 1;
    }
    for (const giga of even ? [4, 3, 2, 1, 0] : [1, 0.1, 0.01, LAST]) {
      const at = x(giga);
      draw('line', { class: 'grid', x1: at, x2: at, y1: 16, y2: y }, grid);
      const words = giga ? yearsText(giga) : 'いま';
      draw('text', { class: 'year', x: Math.min(at, wide - wideOf(words, 11) / 2), y: 11 }, grid).textContent = words;
    }
    this.cursor = draw('rect', { class: 'cursor', height: LANE, rx: 4 }, time);
    time.setAttribute('viewBox', `0 0 ${wide} ${y}`);
    time.style.height = `${y}px`;
    this.bit = held && (this.bits.find(({ at, name, facts }) => at === held.at && name === held.name && facts === held.facts) ?? null);
  }

  private nearest(x: number, y: number): Bit | null {
    let [best, least]: [Bit | null, number] = [null, NEAR];
    for (const bit of this.bits) {
      if (Math.abs(bit.y - y) > LANE / 2) continue;
      const off = Math.max(bit.left - x, 0, x - bit.right);
      if (off < least) [best, least] = [bit, off];
    }
    return best;
  }

  private point(bit: Bit | null): void {
    this.cursor?.classList.toggle('hidden', !bit);
    if (!bit) return this.told.replaceChildren(make('b', BODIES[this.kind].name), ` ${spanText(this.kind)}。帯や点を選ぶと、くわしく読めます`);
    for (const [key, value] of Object.entries({ x: bit.left - 1, y: bit.y - LANE / 2, width: bit.right - bit.left + 2 })) this.cursor?.setAttribute(key, value.toFixed(1));
    this.told.replaceChildren(make('b', `${BODIES[bit.at].name} ┆ ${bit.name}`), ` ${bit.facts}`);
  }

  // 年表の読み方と、同じ内容の表
  private explain(): void {
    const key = (name: string, words: string, color = '') => {
      const node = make('span', words);
      const chip = make('i', '', name);
      if (color) chip.style.background = color;
      node.prepend(chip);
      return node;
    };
    document.getElementById('rock-time-keys')!.replaceChildren(
      key('ramp', '時代の区切り(暗いほど古い)'), key('bar', '年齢の見積もりの幅', GUESS), key('bar', '岩の年齢を測った値の幅', KNOWN), key('dot', 'いちばんありそうな値か、平均'),
    );
    const fill = (id: string, rows: (string | HTMLElement)[][]) => document.getElementById(id)!.replaceChildren(...rows.map((cells) => {
      const row = make('tr');
      row.append(...cells.map((cell, i) => {
        const box = make(i ? 'td' : 'th');
        box.append(cell);
        return box;
      }));
      return row;
    }));
    const noted = (words: string, note?: string) => {
      const node = make('span', words);
      if (note) node.append(make('small', note));
      return node;
    };
    fill('rock-periods', periods().map(({ at, name, latin, from, model }) => [BODIES[at].name, noted(name, latin), from === null ? 'もっと古い' : `${yearsText(from)}年前`, model]));
    fill('rock-ages', AGES.map((age) => [BODIES[age.at].name, noted(age.what, age.note), guessText(age), noted(WAYS[age.way]), linked([AGE_SOURCES[age.src]])[0]]));
  }
}
