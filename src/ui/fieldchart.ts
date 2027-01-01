import { fieldTitle, pauseText, tiltText, timesEarth } from '../fieldcards';
import type { Clock } from '../sky/almanac';
import { BODIES, homeOf } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import {
  FIELDED, FIELD_COLORS, LINE_COLORS, MAGNETS, SPAN, STRENGTH_COLORS, SUMS, aboutField, coefficientsCsv, dipPole, fieldsCsv, gridCsv, hasField, isMagnet, levelOf, loadMagnet, magnetOf,
  magnetismOf, originOf, polePath, polesCsv, seriesCsv, seriesOf, unitOf, yearOf,
} from '../sky/magnetism';
import type { FieldKind, MagnetKind } from '../sky/magnetism';
import type { Spot } from '../world/charted';
import { chartField, epochOf } from '../world/magnetics';
import type { FieldChart as Charted } from '../world/magnetics';
import { HIGH, fetchHeights, rampData } from '../world/mapped';
import { Labels, draw, make } from './figure';
import { saveCsv } from './save';
import { dipText, number, spotText, strength, turnText } from './words';

// ============================================================
// 太陽系の地図の「磁場」(FR-80)。磁場の形を並べて比べ、選んだ天体の、表面の磁場の地図と、調べる場所の表を出す。
// 地球では、1900〜2030年の地図と、選んだ場所での移り変わりのグラフも見られる
// ============================================================

type From = 'all' | 'north' | 'south';
type Mark = 'up' | 'size';
type Trend = 'size' | 'dip' | 'turn';
const REACH = 60;   // 極の上から見る図の端の、極からの角度(度)
const SHARP = 1100; // 地図の画像の、横の画素数の上限
const MARGIN = [56, 10]; // 移り変わりのグラフの、左と右の余白(px)
const HINT = '地図や、表の場所を選ぶと、磁場の強さと向きを読めます';
const COLORS = { up: FIELD_COLORS, size: STRENGTH_COLORS };

// 表に加える、調べてみる場所。緯度と経度(度)
const SPOTS: Partial<Record<MagnetKind, readonly (readonly [name: string, lat: number, lon: number])[]>> = {
  earth: [['東京', 35.66, 139.75], ['パリ', 48.86, 2.29]],
  mars: [['インサイトの着陸地点', 4.5, 135.62], ['ヘラス平原', -42.43, 70.5], ['オリンポス山', 18.65, -133.8]],
  jupiter: [['大青斑', -7.5, -84.5]],
};

// 図の中の位置と、緯度・経度の対応。図の真ん中が0、横の端が±1で、下が正
interface Plan {
  tall: number; // 横幅に対する、縦の割合
  put(spot: Spot): [x: number, y: number];
  take(x: number, y: number): Spot | null; // 図の外なら null
}
const polar = (way: 1 | -1): Plan => ({
  tall: 1,
  put: ({ lat, lon }) => {
    const [r, a] = [(90 - way * lat) / REACH, (lon * Math.PI) / 180];
    return [r * Math.sin(a), way * r * Math.cos(a)];
  },
  take: (x, y) => {
    const r = Math.hypot(x, y);
    return r > 1 ? null : { lat: way * (90 - REACH * r), lon: (Math.atan2(x, way * y) * 180) / Math.PI };
  },
});
const PLANS: Record<From, Plan> = {
  all: {
    tall: 0.5, put: ({ lat, lon }) => [lon / 180, -lat / 180],
    take: (x, y) => (Math.abs(x) > 1 || Math.abs(y) > 0.5 ? null : { lat: -180 * y, lon: 180 * x }),
  },
  north: polar(1), // 経度0度が下
  south: polar(-1), // 経度0度が上
};

const nice = (rough: number): number => {
  const unit = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 2.5, 5, 10].map((n) => n * unit).find((n) => n >= rough * 0.999)!;
};
const apart = (a: Spot, b: Spot): number => { // 2点の間の角度(度)
  const [p, q, l] = [a.lat, b.lat, a.lon - b.lon].map((v) => (v * Math.PI) / 180);
  return (Math.acos(Math.min(1, Math.sin(p) * Math.sin(q) + Math.cos(p) * Math.cos(q) * Math.cos(l))) * 180) / Math.PI;
};
// 強さの平均と範囲。弱い所がほとんど0なら、いちばん強い所だけを書く
const meanText = (unit: 'nT' | 'µT', mean: number, least: number, most: number): string =>
  `平均 ${strength(mean, unit)}(${least < 0.01 * mean ? '最大 ' : `${strength(least, unit).replace(` ${unit}`, '')}〜`}${strength(most, unit)})`;

// 升目の値から、at の列と行の所の値を求める。図の外(NaN)は NaN にする
function blend(from: ArrayLike<number>, wide: number, tall: number, at: Float32Array, into: Float32Array): void {
  for (let k = 0; k < into.length; k++) {
    const [col, row] = [at[2 * k], at[2 * k + 1]];
    if (col !== col) { into[k] = NaN; continue; }
    const [c, r] = [Math.floor(col), Math.floor(row)];
    const [a, b] = [col - c, row - r];
    const [left, right] = [(c + wide) % wide, (c + 1) % wide];
    const [top, low] = [Math.max(0, r) * wide, Math.min(tall - 1, r + 1) * wide];
    into[k] = (from[top + left] * (1 - a) + from[top + right] * a) * (1 - b) + (from[low + left] * (1 - a) + from[low + right] * a) * b;
  }
}
const along = (share: number): string => `${(100 * Math.min(1, Math.max(0, share))).toFixed(1)}%`;

// 天体を、自転の軸と磁石の軸を含む面で切った図。白い線が自転の軸、棒が磁石。r は天体の半径(px)
function sketch(kind: FieldKind, r: number, lines: boolean): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const half = (lines ? 2.1 : 1.5) * r;
  svg.setAttribute('viewBox', `${-half} ${-half} ${2 * half} ${2 * half}`);
  const field = isMagnet(kind) && !magnetOf(kind).crust ? magnetismOf(kind, Date.now()) : null;
  const bar = (x: number, y: number, turn: number, long: number, wide: number, outward: boolean) => {
    const group = draw('g', { transform: `translate(${(x * r).toFixed(2)} ${(-y * r).toFixed(2)}) rotate(${turn.toFixed(1)})` }, svg);
    for (const top of [true, false]) draw('rect', { x: (-wide * r) / 2, y: top ? -long * r : 0, width: wide * r, height: long * r, fill: LINE_COLORS[top === outward ? 'out' : 'into'] }, group);
    return group;
  };
  if (field) {
    const { centre: [x, y, z], lon, tilt, outward } = field.dipole;
    const side = x * Math.cos((lon * Math.PI) / 180) - z * Math.sin((lon * Math.PI) / 180); // 中心のずれのうち、この面の中の横の成分
    if (lines) {
      const group = draw('g', { class: 'loops', transform: `translate(${(side * r).toFixed(2)} ${(-y * r).toFixed(2)}) rotate(${tilt.toFixed(1)})` }, svg);
      for (const size of [1.15, 1.7]) for (const way of [1, -1]) {
        for (const [from, to, tone] of [[0, 72, outward ? 'out' : 'into'], [72, 108, 'level'], [108, 180, outward ? 'into' : 'out']] as const) {
          const points = Array.from({ length: 13 }, (_, i) => {
            const a = ((from + ((to - from) * i) / 12) * Math.PI) / 180;
            const far = size * r * Math.sin(a) ** 2;
            return `${(way * far * Math.sin(a)).toFixed(1)} ${(-far * Math.cos(a)).toFixed(1)}`;
          });
          draw('path', { d: `M${points.join('L')}`, stroke: LINE_COLORS[tone] }, group);
        }
      }
    }
    draw('circle', { r, class: 'ball' }, svg);
    draw('line', { y1: -1.42 * r, y2: 1.42 * r, class: 'spin' }, svg);
    bar(side, y, tilt, 0.5, 0.3, outward);
    return svg;
  }
  draw('circle', { r, class: 'ball' }, svg);
  draw('line', { y1: -1.42 * r, y2: 1.42 * r, class: 'spin' }, svg);
  // 岩に残った磁気は、向きのそろわない小さな磁石で表す。置き方は、でたらめ
  const bits = kind === 'mars' ? [[102, 20], [126, 150], [147, 60], [168, 200], [190, 100], [213, 330], [238, 240], [70, 300]] : kind === 'moon' ? [[55, 30], [160, 130], [285, 250]] : [];
  for (const [at, turn] of bits) {
    const far = 0.8;
    bar(far * Math.sin((at * Math.PI) / 180), far * Math.cos((at * Math.PI) / 180), turn, kind === 'mars' ? 0.15 : 0.1, kind === 'mars' ? 0.13 : 0.09, at % 2 === 0);
  }
  return svg;
}

interface Place {
  names: string[];
  spot: Spot;
  ring: boolean; // 経度によらず、緯度だけで決まる所
}
// 図の画素ごとの、磁場の地図と、標高の地図での位置
interface Cells {
  key: string;
  tall: number;
  at: Float32Array; // 列と行。図の外は NaN
  land: Float32Array | null; // 陸と海を分ける、明るさの倍率
  values: Float32Array;
}

export class FieldChart {
  private readonly all = document.getElementById('field-all')!;
  private readonly head = document.getElementById('field-head')!;
  private readonly frame = document.getElementById('field-map')!;
  private readonly canvas = this.frame.querySelector('canvas')!;
  private readonly plot = this.frame.querySelector('svg')!;
  private readonly legend = document.getElementById('field-legend')!;
  private readonly now = make('b'); // 凡例の中の、読んでいる値の印
  private readonly slider = document.querySelector<HTMLInputElement>('#field-year input')!;
  private readonly label = document.querySelector<HTMLOutputElement>('#field-year output')!;
  private readonly reading = document.getElementById('field-reading')!;
  private readonly list = document.getElementById('field-list')!;
  private readonly go = document.getElementById('field-go') as HTMLButtonElement;
  private readonly ranks = document.getElementById('field-ranks') as unknown as SVGSVGElement;
  private readonly froms = [...document.querySelectorAll<HTMLButtonElement>('#field-froms button')];
  private readonly marks = [...document.querySelectorAll<HTMLButtonElement>('#field-marks button')];
  private readonly past = document.getElementById('field-past')!; // 選んだ場所の移り変わり
  private readonly trend = this.past.querySelector('svg')!;
  private readonly trends = [...this.past.querySelectorAll('button')];
  private readonly faces = new Map<FieldKind, HTMLButtonElement>();
  private readonly labels = new Labels<string>();
  private readonly ramps = { up: rampData(FIELD_COLORS), size: rampData(STRENGTH_COLORS) };
  private kind: FieldKind = 'earth';
  private from: From = 'all';
  private mark: Mark = 'up';
  private line: Trend = 'turn';
  private year: number | null = null; // 選んだ年。null なら、時計の日時
  private made: Charted | null = null; // 出している地図
  private places: Place[] = [];
  private spot: Spot | null = null; // 読んでいる場所
  private heights: Int16Array | null = null;
  private cells: Cells | null = null;
  private half = 160; // 図の横幅の半分(px)
  private busy = false;
  private cross: SVGElement | null = null;

  constructor(private readonly clock: Clock, onPick: (kind: BodyKind) => void, onGo: (kind: BodyKind, field: boolean) => void) {
    for (const kind of FIELDED) {
      const button = make('button');
      button.append(sketch(kind, 14, false), make('span', BODIES[kind].name));
      button.addEventListener('click', () => onPick(kind));
      this.faces.set(kind, button);
    }
    this.all.replaceChildren(...this.faces.values());
    for (const button of this.froms) button.addEventListener('click', () => { this.from = button.dataset.from as From; this.draw(); });
    for (const button of this.marks) button.addEventListener('click', () => { this.mark = button.dataset.mark as Mark; this.draw(); });
    this.go.addEventListener('click', () => onGo(this.kind, isMagnet(this.kind)));
    [this.slider.min, this.slider.max] = SPAN.map(String);
    const turn = (year: number) => {
      this.year = Math.min(SPAN[1], Math.max(SPAN[0], Math.round(year)));
      this.slider.value = String(this.year);
      this.label.textContent = `${this.year}年`;
      this.load();
    };
    this.slider.addEventListener('input', () => turn(Number(this.slider.value)));
    for (const button of this.trends) button.addEventListener('click', () => { this.line = button.dataset.line as Trend; this.recall(); });
    const aim = (e: PointerEvent) => { // グラフの上で、年を選ぶ
      const { left, width } = this.trend.getBoundingClientRect();
      if (e.buttons) turn(SPAN[0] + ((SPAN[1] - SPAN[0]) * (e.clientX - left - MARGIN[0])) / (width - MARGIN[0] - MARGIN[1]));
    };
    this.trend.addEventListener('pointerdown', aim);
    this.trend.addEventListener('pointermove', aim);

    const press = (id: string, run: () => void) => document.getElementById(id)!.addEventListener('click', run);
    const stamp = () => (this.kind === 'earth' ? `earth-${Math.floor(this.made!.field.year!)}` : this.kind);
    press('field-csv', () => saveCsv(`cosmoliner-field-${stamp()}.csv`, gridCsv(this.made!.field)));
    press('field-terms-csv', () => saveCsv(`cosmoliner-field-${stamp()}-coefficients.csv`, coefficientsCsv(this.made!.field)));
    press('field-poles-csv', () => saveCsv('cosmoliner-magnetic-poles.csv', polesCsv()));
    press('field-series-csv', () => saveCsv('cosmoliner-field-earth-series.csv', seriesCsv(this.spot!)));
    press('field-all-csv', () => {
      const button = document.getElementById('field-all-csv') as HTMLButtonElement;
      button.disabled = true;
      Promise.all((Object.keys(MAGNETS) as MagnetKind[]).map((kind) => chartField(kind, this.date)))
        .then((all) => saveCsv('cosmoliner-fields.csv', fieldsCsv(all)), (error) => this.fail(error))
        .finally(() => { button.disabled = false; });
    });

    const take = (e: PointerEvent): Spot | null => {
      const { left, top } = this.plot.getBoundingClientRect();
      return PLANS[this.from].take((e.clientX - left) / this.half - 1, (e.clientY - top) / this.half - PLANS[this.from].tall);
    };
    const hold = (e: PointerEvent) => {
      const spot = take(e);
      if (!spot) return;
      const keep = e.type === 'pointerdown' || e.pointerType !== 'mouse'; // マウスでは、押した所だけを覚える
      if (keep) this.spot = spot;
      this.read(spot);
      if (keep) this.recall();
    };
    this.plot.addEventListener('pointerdown', hold);
    this.plot.addEventListener('pointermove', hold);
    this.plot.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.read(this.spot); });
    this.plot.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: [0, -2], ArrowRight: [0, 2], ArrowUp: [2, 0], ArrowDown: [-2, 0] }[e.key];
      if (!step) return;
      e.preventDefault();
      const { lat, lon } = this.spot ?? { lat: 0, lon: 0 };
      this.read(this.spot = { lat: Math.min(90, Math.max(-90, lat + step[0])), lon: ((lon + step[1] + 540) % 360) - 180 });
      this.recall();
    });
  }

  private get date(): number {
    return this.year === null ? this.clock.date : Date.UTC(this.year, 0, 1);
  }

  // chosen の磁場を出す。磁場のことが書いてない衛星では、その惑星のもの。here は、いまいる天体
  show(chosen: BodyKind, here: BodyKind | null): void {
    const kind: FieldKind = hasField(chosen) ? chosen : homeOf(chosen);
    if (kind !== this.kind) this.spot = null;
    this.kind = kind;
    for (const [other, button] of this.faces) button.setAttribute('aria-pressed', String(other === kind));
    const { name } = BODIES[kind];
    const magnet = isMagnet(kind);
    this.go.disabled = !magnet && kind === here;
    this.go.textContent = kind === here ? (magnet ? `いまいる${name}の磁力線を見る` : `${name}にいます`) : magnet ? `${name}へ行って、磁力線を見る` : `${name}へ行く`;
    const { text, from, sources } = aboutField(kind);
    document.getElementById('field-note')!.textContent = text;
    document.getElementById('field-sources')!.replaceChildren(`もとにしたのは、${from}。出典: `, ...sources.flatMap(([source, url], i) => {
      const link = Object.assign(make('a', source), { href: url, target: '_blank', rel: 'noopener' });
      return i ? ['、', link] : [link];
    }));
    const panel = this.head.closest<HTMLElement>('.chart-field')!;
    panel.classList.toggle('blank', !magnet);
    panel.classList.toggle('dated', kind === 'earth');
    this.slider.value = String(Math.floor(yearOf(this.date)));
    this.label.textContent = `${this.slider.value}年`;
    if (this.made && this.made.field.kind !== kind) this.made = null;
    this.rank();
    this.draw();
    this.load();
  }

  private fail(error: unknown): void {
    console.warn('磁場のデータを読み込めませんでした', error);
    this.reading.textContent = '磁場のデータを読み込めませんでした。通信を確かめて、もう一度選んでください';
  }

  // いまの天体と年代の地図を用意する。つまみを動かしている間は、1つずつ作って、途中の年を飛ばす
  private async load(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await Promise.all((Object.keys(MAGNETS) as MagnetKind[]).map(loadMagnet));
      for (const [kind, button] of this.faces) button.firstElementChild!.replaceWith(sketch(kind, 14, false));
      for (;;) {
        const { kind, date } = this;
        if (!isMagnet(kind)) break;
        const made = await chartField(kind, date);
        if (this.kind !== kind) continue;
        this.made = made;
        this.draw();
        if (epochOf(kind, this.date) === epochOf(kind, date)) break;
      }
      if (this.kind === 'earth' && !this.heights) {
        this.heights = await fetchHeights('earth', 20);
        if (this.kind === 'earth') this.draw();
      }
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy = false;
    }
  }

  private draw(): void {
    for (const button of this.froms) button.setAttribute('aria-pressed', String(button.dataset.from === this.from));
    for (const button of this.marks) button.setAttribute('aria-pressed', String(button.dataset.mark === this.mark));
    this.introduce();
    if (!isMagnet(this.kind)) return;
    const { frame, canvas, plot, from } = this;
    const { tall } = PLANS[from];
    const wide = Math.max(200, Math.min(frame.parentElement!.clientWidth, from === 'all' ? Infinity : Math.min(440, Math.max(300, innerHeight - 460))));
    this.half = wide / 2;
    frame.style.width = `${wide}px`;
    frame.style.height = `${wide * tall}px`;
    plot.setAttribute('viewBox', `${-this.half} ${-this.half * tall} ${wide} ${wide * tall}`);
    const sharp = Math.min(SHARP, 2 * Math.round((wide * Math.min(2, devicePixelRatio)) / 2));
    if (canvas.width !== sharp || canvas.height !== sharp * tall) [canvas.width, canvas.height] = [sharp, sharp * tall];
    this.places = this.made ? this.find() : [];
    this.paint();
    this.overlay();
    this.explain();
    this.tabulate();
    this.read(this.spot);
    this.recall();
  }

  // 見出しの図と、まとめの値
  private introduce(): void {
    const { kind, made } = this;
    const rows: [string, string][] = [['成り立ち', originOf(kind)]];
    if (isMagnet(kind) && made) {
      const { field, map } = made;
      const unit = unitOf(kind);
      const force: [string, string] = [`強さ(${levelOf(kind)})`, meanText(unit, map.mean, map.least.size, map.most.size)];
      if (magnetOf(kind).crust) {
        const mean = (from: number, to: number) => { // 緯度の範囲の中の、強さの平均
          let [sum, area] = [0, 0];
          for (let j = 0; j < map.tall; j++) {
            const lat = 90 - ((j + 0.5) * 180) / map.tall;
            if (lat < from || lat > to) continue;
            const weight = Math.cos((lat * Math.PI) / 180);
            for (let i = 0; i < map.wide; i++) sum += weight * map.size[j * map.wide + i];
            area += weight * map.wide;
          }
          return strength(sum / area, unit);
        };
        rows.push(['全体の磁場', 'なし'], force, ['北緯30°より北の平均', mean(30, 90)], ['南緯30°より南の平均', mean(-90, -30)]);
      } else {
        const { dipole, moment, offset } = field;
        const [digits, power] = moment.toExponential(2).split('e+');
        rows.push(
          ['自転の軸との傾き', tiltText(kind, dipole.tilt)],
          ['中心のずれ', offset.km < 1 ? '分からない' : `${number(offset.km)} km(半径の${number((100 * offset.km) / BODIES[kind].equator)}%)`],
          ['棒磁石の形の割合', dipole.share > 0.999 ? '分からない' : `${number(100 * dipole.share)}%`],
          force,
          ['磁石としての大きさ', `${digits}×10${[...power].map((n) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(n)]).join('')} A m²${kind === 'earth' ? '' : `(${timesEarth(moment)})`}`],
          ['磁気圏の端(中心から)', pauseText(kind)],
        );
      }
    }
    const facts = make('dl');
    facts.append(...rows.map(([title, value]) => {
      const row = make('div');
      row.append(make('dt', title), make('dd', value.replaceAll(' ', '\u00a0').replace('〜', '\u2060〜\u2060').replace('(', '\u200b('))); // 行は、かっこの前でだけ変える
      return row;
    }));
    const words = make('div');
    words.append(make('h3', fieldTitle(kind)), facts);
    this.head.replaceChildren(sketch(kind, 30, true), words);
  }

  // 表に出す場所。近い所は、1つにまとめる
  private find(): Place[] {
    const { field, map } = this.made!;
    const { kind } = field;
    const { crust, axial } = magnetOf(kind);
    const places: Place[] = [];
    const add = (name: string, spot: Spot, ring = false) => {
      const same = ring ? undefined : places.find((place) => apart(place.spot, spot) < 2);
      if (same) same.names.push(name);
      else places.push({ names: [name], spot, ring });
    };
    if (kind === 'earth') {
      const { into, out } = field.poles;
      add('北磁極', dipPole(field, true));
      add('南磁極', dipPole(field, false));
      add('地磁気北極', into);
      add('地磁気南極', out);
    } else if (!crust) {
      const { out, into } = field.poles;
      add('磁力線が出る極', axial ? { ...out, lon: 0 } : out);
      add('磁力線が入る極', axial ? { ...into, lon: 0 } : into);
    }
    add('いちばん強い所', map.most);
    if (!crust) add(axial ? 'いちばん弱い緯度' : 'いちばん弱い所', map.least, axial);
    for (const [name, lat, lon] of SPOTS[kind] ?? []) add(name, { lat, lon });
    return places;
  }

  // 画素ごとの地図の上の位置を用意する
  private grid(wide: number, across: number): Cells {
    const key = `${this.from},${wide},${across}`;
    if (this.cells?.key !== key) {
      const plan = PLANS[this.from];
      const tall = Math.round(wide * plan.tall);
      const at = new Float32Array(2 * wide * tall).fill(NaN);
      for (let j = 0, k = 0; j < tall; j++) for (let i = 0; i < wide; i++, k += 2) {
        const spot = plan.take((2 * i + 1) / wide - 1, (2 * j + 1) / wide - plan.tall);
        if (spot) [at[k], at[k + 1]] = [((spot.lon + 180) / 360) * across - 0.5, ((90 - spot.lat) / 360) * across - 0.5];
      }
      this.cells = { key, tall, at, land: null, values: new Float32Array(wide * tall) };
    }
    const cells = this.cells!;
    if (this.kind === 'earth' && this.heights && !cells.land) {
      const scale = HIGH.wide / across;
      const { at } = cells;
      blend(this.heights, HIGH.wide, HIGH.tall, at.map((value) => (value + 0.5) * scale - 0.5), (cells.land = new Float32Array(cells.values.length)));
      for (let k = 0; k < cells.land.length; k++) cells.land[k] = 0.78 + 0.32 * Math.min(1, Math.max(0, 0.5 + cells.land[k] / 60));
    }
    return cells;
  }

  // 強さを等しい値ごとに結ぶ線の、間の値(nT)
  private get step(): number {
    return nice(magnetOf(this.kind as MagnetKind).range / 8);
  }

  private paint(): void {
    const { made, mark, canvas } = this;
    const brush = canvas.getContext('2d')!;
    brush.clearRect(0, 0, canvas.width, canvas.height);
    if (!made) return;
    const { map } = made;
    const { range, crust } = magnetOf(made.field.kind);
    const wide = canvas.width;
    const { tall, at, land, values } = this.grid(wide, map.wide);
    blend(mark === 'up' ? map.up : map.size, map.wide, map.tall, at, values);
    const image = brush.createImageData(wide, tall);
    const ramp = this.ramps[mark];
    const { step } = this;
    const thick = 0.35 + 0.55 * Math.min(2, devicePixelRatio);
    for (let k = 0; k < values.length; k++) {
      const value = values[k];
      if (value !== value) continue;
      const i = 4 * Math.min(255, Math.max(0, Math.round(255 * (mark === 'up' ? (value / range + 1) / 2 : value / range))));
      const light = land && this.kind === 'earth' ? land[k] : 1;
      let line = 0;
      if (!crust) {
        const slope = Math.abs(values[k + 1] - value) + Math.abs(values[k + wide] - value);
        const gap = mark === 'up' ? Math.abs(value) : Math.abs(value - step * Math.round(value / step));
        if (slope > 0) line = (mark === 'up' ? 0.75 : 0.45) * Math.min(1, Math.max(0, thick - gap / slope));
      }
      for (let c = 0; c < 3; c++) image.data[4 * k + c] = ramp[i + c] * light * (1 - line) + 240 * line;
      image.data[4 * k + 3] = 255;
    }
    brush.putImageData(image, 0, 0);
  }

  // 経緯線・場所の印・磁極の動きを、地図に重ねる
  private overlay(): void {
    const { plot, from, half, places, labels } = this;
    const plan = PLANS[from];
    const at = (spot: Spot) => plan.put(spot).map((n) => n * half);
    const way = from === 'south' ? -1 : 1;
    plot.replaceChildren();
    labels.clear();
    plot.setAttribute('aria-label', `${fieldTitle(this.kind)}の地図。矢印のキーで、場所を変えて読めます`);
    const pin = ([x, y]: readonly number[]) => draw('g', { transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` }, plot);
    const text = (words: string, x: number, y: number, name = '') => { draw('text', { x: x.toFixed(1), y: y.toFixed(1), class: `scale ${name}` }, plot).textContent = words; };
    const east = (lon: number) => `${Math.abs(lon)}°${lon % 180 ? (lon < 0 ? 'W' : 'E') : ''}`;
    if (from === 'all') {
      for (let lon = -150; lon < 180; lon += 30) draw('line', { class: 'grid', x1: (half * lon) / 180, x2: (half * lon) / 180, y1: -half / 2, y2: half / 2 }, plot);
      for (let lat = -60; lat <= 60; lat += 30) {
        draw('line', { class: 'grid', x1: -half, x2: half, y1: (-half * lat) / 180, y2: (-half * lat) / 180 }, plot);
        text(`${Math.abs(lat)}°${lat ? (lat < 0 ? 'S' : 'N') : ''}`, 3 - half, (-half * lat) / 180 - 3, 'start');
      }
      for (const lon of [-120, -60, 0, 60, 120]) text(east(lon), (half * lon) / 180, half / 2 - 4);
    } else {
      for (const lat of [80, 60, 40]) {
        draw('circle', { class: 'grid', r: (half * (90 - lat)) / REACH }, plot);
        if (lat === 80) continue; // 極の近くは、磁極の名前のために空けておく
        const [x, y] = at({ lat: way * lat, lon: 45 });
        text(`${lat}°${way < 0 ? 'S' : 'N'}`, x, y + 4);
      }
      for (let lon = 0; lon < 360; lon += 30) {
        const [x, y] = at({ lat: way * (90 - REACH), lon });
        draw('line', { class: 'grid', x2: x, y2: y }, plot);
        if (lon % 180 === 0) text(east(lon), 0, y * 0.95 + 4);
        else if (lon % 90 === 0) text(east(lon > 180 ? lon - 360 : lon), Math.sign(x) * (half - 3), 4, x < 0 ? 'start' : 'end');
      }
    }
    labels.avoid(plot.querySelectorAll<SVGElement>('text'));
    if (from !== 'all' && this.kind === 'earth' && this.made) {
      const path = polePath().map(({ year, north, south }) => ({ year, spot: at(way > 0 ? north : south) }));
      draw('path', { class: 'track', d: `M${path.map(({ spot }) => spot.map((n) => n.toFixed(1)).join(' ')).join('L')}` }, plot);
      const long = Math.hypot(...path[0].spot.map((n, i) => n - path.at(-1)!.spot[i]));
      for (const { year, spot } of path) {
        const named = year === SPAN[0] || year === SPAN[1] || (year % 50 === 0 && long > 50); // 短い道のりでは、始めと終わりの年だけを書く
        const mark = pin(spot);
        draw('circle', { class: 'step', r: named ? 3 : 1.8 }, mark);
        if (!named) continue;
        labels.add(String(year), `${year}年`, 4, mark, 'scale');
        labels.move(String(year), spot[0], spot[1]);
      }
    }
    for (const { names, spot, ring } of places) {
      const [x, y] = at(spot);
      if (ring || !plan.take(x / half, y / half)) continue;
      const mark = pin([x, y]);
      draw('circle', { class: 'spot', r: 4.5, fill: LINE_COLORS[this.made!.field.at(spot).up > 0 ? 'out' : 'into'] }, mark);
      labels.add(names[0], names[0], 5, mark);
      labels.move(names[0], x, y);
    }
    labels.arrange(half, half * plan.tall);
    this.cross = draw('g', { class: 'cross' }, plot);
    for (const [name, set] of [['circle', { r: 7 }], ['line', { x1: -15, x2: -7 }], ['line', { x1: 7, x2: 15 }], ['line', { y1: -15, y2: -7 }], ['line', { y1: 7, y2: 15 }]] as const) draw(name, set, this.cross);
  }

  private explain(): void {
    const kind = this.kind as MagnetKind;
    const { mark } = this;
    const { range, crust } = magnetOf(kind);
    const unit = unitOf(kind);
    const low = mark === 'up' ? -1 : 0;
    const bar = make('i');
    bar.style.background = `linear-gradient(90deg, ${COLORS[mark].map(([value, color]) => `${color} ${along((value - low) / (1 - low))}`).join(', ')})`;
    const plain = (nano: number): string => { // 切りのよい値なので、有効数字をそろえずに書く
      const value = unit === 'nT' ? nano : nano / 1000;
      return number(value, value % 1 ? 1 : 0);
    };
    const ticks = (mark === 'up' ? [-1, -0.5, 0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1]).map((share) => {
      const tick = make('span', `${plain(share * range)}${share === 1 ? ` ${unit}` : ''}`);
      tick.style.left = along((share - low) / (1 - low));
      return tick;
    });
    const over = crust ? '外れた値も、端の色' : '';
    const track = this.from !== 'all' && kind === 'earth' ? `点の列は、5年ごとの${this.from === 'north' ? '北' : '南'}磁極` : '';
    const words = mark === 'up' ? ['橙は磁力線が出る所、青は入る所', over || '白い線は、磁場が水平になる所', track] : ['明るいほど強い', over || `線は、${plain(this.step)} ${unit}ごと`, track];
    this.legend.replaceChildren(bar, ...ticks, this.now, make('em', words.filter(Boolean).join('。')));
  }

  private tabulate(): void {
    const field = this.made?.field;
    if (!field) return this.list.replaceChildren();
    const unit = unitOf(field.kind);
    this.list.replaceChildren(...this.places.map(({ names, spot, ring }) => {
      const row = make('tr');
      const title = make('th');
      const button = make('button', names.join('・'));
      const place = spotText(spot, 1);
      title.append(button, make('small', ring || Math.abs(spot.lat) > 89.95 ? `${place.split('° ')[0]}°${ring ? '(どの経度でも)' : ''}` : place));
      const { size, dip, turn } = field.at(spot);
      row.append(title, make('td', strength(size, unit)), make('td', dipText(dip)), make('td', Math.abs(dip) > 89.5 || Math.abs(spot.lat) > 89.9 ? '─' : turnText(turn)));
      row.addEventListener('click', () => {
        this.spot = spot;
        const [x, y] = PLANS[this.from].put(spot);
        if (!PLANS[this.from].take(x, y)) this.from = 'all';
        this.draw();
      });
      return row;
    }));
  }

  // 場所の磁場を読む。null なら、読むのをやめる
  private read(spot: Spot | null): void {
    const { reading, cross, made } = this;
    const [x, y] = spot ? PLANS[this.from].put(spot) : [0, 0];
    const seen = spot !== null && PLANS[this.from].take(x, y) !== null;
    cross?.classList.toggle('hidden', !seen);
    cross?.setAttribute('transform', `translate(${(x * this.half).toFixed(1)} ${(y * this.half).toFixed(1)})`);
    this.now.classList.toggle('hidden', !spot || !made);
    (document.getElementById('field-series-csv') as HTMLButtonElement).disabled = !this.spot;
    if (!made) { reading.textContent = '計算しています…'; return; }
    if (!spot) { reading.textContent = HINT; return; }
    const unit = unitOf(made.field.kind);
    const { size, up, dip, turn } = made.field.at(spot);
    const { range } = magnetOf(made.field.kind);
    this.now.style.left = along(this.mark === 'up' ? (up / range + 1) / 2 : size / range);
    reading.replaceChildren(make('b', spotText(spot, 1)), ` ${[
      `強さ ${strength(size, unit)}`, `伏角 ${dipText(dip)}`, `偏角 ${Math.abs(dip) > 89.5 || Math.abs(spot.lat) > 89.9 ? '─' : turnText(turn)}`, `垂直な成分 ${strength(up, unit)}`,
    ].map((words) => words.replaceAll(' ', '\u00a0')).join(' ┆ ')}`);
  }

  // 選んだ場所の磁場の、1900年からの移り変わり
  private recall(): void {
    const { past, trend, trends, spot, line, made } = this;
    const shown = this.kind === 'earth' && spot !== null && made !== null;
    past.classList.toggle('hidden', !shown);
    if (!shown) return;
    for (const button of trends) button.setAttribute('aria-pressed', String(button.dataset.line === line));
    const wide = past.clientWidth;
    const [top, bottom] = [8, 104];
    const size = line === 'size' ? 1000 : 1; // 強さは µT で
    let last = NaN;
    const points = seriesOf(spot).map(({ year, reading }) => {
      let value = reading[line] / size;
      if (line === 'turn' && last === last) value += 360 * Math.round((last - value) / 360); // 真南をまたいでも、線をつなぐ
      last = value;
      return { year, value };
    });
    const [least, most] = [Math.min(...points.map(({ value }) => value)), Math.max(...points.map(({ value }) => value))];
    const room = Math.max(1, 0.12 * (most - least));
    const [low, high] = [least - room, most + room];
    const x = (year: number) => MARGIN[0] + ((wide - MARGIN[0] - MARGIN[1]) * (year - SPAN[0])) / (SPAN[1] - SPAN[0]);
    const y = (value: number) => bottom - ((bottom - top) * (value - low)) / (high - low);
    trend.setAttribute('viewBox', `0 0 ${wide} ${bottom + 20}`);
    trend.style.height = `${bottom + 20}px`;
    trend.replaceChildren();
    const text = (words: string, set: Record<string, string | number>) => { draw('text', set, trend).textContent = words; };
    const step = nice((high - low) / 3.5);
    const digits = step >= 1 && step % 1 === 0 ? 0 : 1;
    for (let value = Math.ceil(low / step) * step; value <= high; value += step) {
      draw('line', { class: 'grid', x1: MARGIN[0], x2: wide - MARGIN[1], y1: y(value), y2: y(value) }, trend);
      const angle = ((((value + 180) % 360) + 360) % 360) - 180;
      const words = number(Math.abs(line === 'size' ? value : angle), digits);
      text(line === 'size' ? `${words} µT` : `${Math.abs(angle) < 1e-6 ? '' : line === 'dip' ? (angle < 0 ? '上へ' : '下へ') : angle < 0 ? '西へ' : '東へ'}${words}°`, { x: MARGIN[0] - 6, y: y(value) + 4, class: 'end' });
    }
    for (let year: number = SPAN[0]; year <= SPAN[1]; year += wide > 400 ? 20 : 40) text(String(year), { x: x(year), y: bottom + 16 });
    draw('path', { class: 'line', d: `M${points.map(({ year, value }) => `${x(year).toFixed(1)} ${y(value).toFixed(1)}`).join('L')}` }, trend);
    const year = made.field.year!;
    const i = Math.min(points.length - 2, Math.floor((year - SPAN[0]) / (points[1].year - SPAN[0])));
    const share = (year - points[i].year) / (points[i + 1].year - points[i].year);
    draw('line', { class: 'now', x1: x(year), x2: x(year), y1: top, y2: bottom }, trend);
    draw('circle', { class: 'dot', r: 4.5, cx: x(year), cy: y(points[i].value + share * (points[i + 1].value - points[i].value)) }, trend);
    trend.setAttribute('aria-label', `${spotText(spot, 1)}の${trends.find((button) => button.dataset.line === line)!.textContent}の、1900〜2030年の移り変わり`);
  }

  // 強さの範囲と平均を、天体どうしで比べる図。横の目盛りは、1つごとに10倍
  private rank(): void {
    const { ranks } = this;
    const wide = Math.max(240, ranks.parentElement!.clientWidth);
    const roomy = wide > 600;
    const [left, right, high, top] = [72, roomy ? 190 : 72, 22, 4];
    const kinds = FIELDED.filter(isMagnet);
    const bottom = top + high * kinds.length;
    const [low, most] = [2, 6.6]; // 目盛りの端(nT の対数)
    const x = (nano: number) => left + ((wide - left - right) * (Math.max(low, Math.log10(nano)) - low)) / (most - low);
    ranks.setAttribute('viewBox', `0 0 ${wide} ${bottom + 20}`);
    ranks.style.height = `${bottom + 20}px`;
    ranks.replaceChildren();
    const text = (words: string, set: Record<string, string | number>, into: Element = ranks) => { draw('text', set, into).textContent = words; };
    for (const [nano, words] of [[1e2, '100 nT'], [1e3, '1 µT'], [1e4, '10'], [1e5, '100'], [1e6, '1,000 µT']] as const) {
      draw('line', { class: 'grid', x1: x(nano), x2: x(nano), y1: top, y2: bottom }, ranks);
      text(words, { x: x(nano), y: bottom + 15 });
    }
    for (const [i, kind] of kinds.entries()) {
      const { mean, least, most: peak } = SUMS[kind];
      const unit = unitOf(kind);
      const y = top + high * (i + 0.5);
      const row = draw('g', { class: kind === this.kind ? 'chosen' : '' }, ranks);
      draw('rect', { class: 'back', x: 0, y: y - high / 2, width: wide, height: high, rx: 5 }, row);
      text(BODIES[kind].name, { x: 6, y: y + 4, class: 'start' }, row);
      draw('rect', { class: 'bar', x: x(least).toFixed(1), y: y - 4, width: (x(peak) - x(least)).toFixed(1), height: 8, rx: 4 }, row);
      draw('circle', { class: 'mean', cx: x(mean).toFixed(1), cy: y, r: 5 }, row);
      text(roomy ? meanText(unit, mean, least, peak) : strength(mean, unit), { x: wide - 6, y: y + 4, class: 'end' }, row);
      row.addEventListener('click', () => this.faces.get(kind)!.click());
    }
  }
}
