import { craftSpot } from '../craftcards';
import type { BodyKind } from '../sky/bodies';
import { crafts } from '../sky/crafts';
import { INSIDES, STUFF } from '../sky/interiors';
import type { Mission } from '../sky/missions';
import type { Named, Place } from '../sky/names';
import { rocks } from '../sky/rocks';
import type { Unit } from '../sky/strata';
import type { Charted, Jump, Keyed, Layer, Legend, Readout, Views } from '../world/charted';
import { isDrawn, isPicture } from '../world/mapped';
import { markKeys } from './craftkeys';
import { rule } from './picture';
import type { Find, Sight } from './skyguide';
import { about, atmospheres, dipText, length, number, pressure, spotText, strength, three, titleOf, turnText, within } from './words';

// 惑星と地表の地図の欄(FR-72): 照準の先の読み取り、地図の種類と重ねるものの切り替え、地名の検索、色の凡例。
// 照準が空に向いているときは、星を読む(FR-77)

interface Callbacks {
  onLayer(layer: Layer): void;
  onFind(place: Place): void;
  onCraft(one: Mission): void; // 探査機の降りた所へ向かう
  onGaze(star: Find): void; // 星や星座のほうを向く
  onMiss(words: string): void; // さがした名前がなかった
  onJump(to: Jump): void; // 日付を、季節の変わり目へ移す
  onRuler(): void; // 2点の間を測る
  onLink(): void;
  onPicture(): void;
  onCount(): void; // 照準の先で、クレーターを数える(FR-87)
}

const AIM = '照準を合わせた所の、緯度と経度を読めます';
const AIM_SKY = '空に照準を合わせると、星の名前を読めます';
const NAMELESS = '名前の付いていない所';
const SKY_VIEWS: readonly (keyof Views)[] = ['figures', 'circles'];

// 名前でさがせる物
interface Entry {
  words: string;                // 候補に出す言葉
  short: readonly string[];     // ほかの呼び方
  listed: boolean;              // 候補に出すか
  keys?: string[];              // 呼び方を、書き方の違いを除いた形にしたもの。初めてさがすときに作る
  run(): void;
}

// 全角と半角、大文字と小文字、平仮名と片仮名、ラテン文字の上下の記号、空白と中点の違いを除く
function plain(text: string): string {
  return text.normalize('NFKD').toLowerCase().replace(/[\s・\u0300-\u036f]/g, '').replace(/[ァ-ヶ]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) - 0x60));
}

function put(node: Element, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}
// 行が変わってよい所で分けて書く
function putParts(node: Element, parts: readonly string[]): void {
  if (node.textContent === parts.join('') && node.childElementCount === parts.length) return;
  node.replaceChildren(...parts.map((part) => {
    const words = document.createElement('span');
    words.textContent = part;
    return words;
  }));
}

// 読み取りに書く、地質図の単元。名前・時代・年代
export function unitParts(kind: BodyKind, unit: Unit | null): string[] {
  const { ageText, eraText, sheetOf } = rocks()!;
  const sheet = sheetOf(kind)!;
  const words = unit ? [`${unit.name} ${unit.code}`, eraText(sheet, unit)] : ['地質図のない所', '\u00a0'];
  return sheet.models.length ? [...words, (unit && ageText(sheet, unit)) ?? '\u00a0'] : words; // 行の数は、そろえておく
}

// 宇宙から読むときの、緯度と経度と標高(km)の、小数点より下の桁の数。全球の粗い標高(月で約10 kmごと)より細かければ、1桁増やす
export const digitsOf = ({ grain }: Readout): number => (grain?.[1] && grain[1] < 9500 ? 2 : 1);

// 見ている写真と、標高の、データの細かさ
export function grainText(chart: Charted, grain: Readout['grain']): string {
  const [photo, height] = grain ?? [null, null];
  const parts = [photo && `${isPicture(chart.layer) ? '写真' : chart.nameOf(chart.unit < 1 ? 'look' : chart.layer)} ${about(photo)}`, height && `標高 ${about(height)}`].filter(Boolean);
  return parts.length ? `細かさ: ${parts.join('、')}` : '';
}

export class MapTools {
  readonly views: Views = { names: true, grid: false, plain: false, spin: false, year: false, figures: false, circles: false, inside: false, field: false, craft: false };
  private readonly panel = document.getElementById('map')!;
  private readonly button = document.getElementById('map-btn') as HTMLButtonElement;
  private readonly layers = document.getElementById('layers')!;
  private readonly toggles = [...document.querySelectorAll<HTMLButtonElement>('#views button')];
  private readonly find = document.getElementById('find') as HTMLFormElement;
  private readonly words = this.find.querySelector('input')!;
  private readonly names = document.getElementById('find-names')!;
  private readonly legend = document.getElementById('legend')!;
  private readonly now = document.createElement('b');
  private readonly grain = document.getElementById('grain')!;
  private readonly keys = document.getElementById('craft-keys')!; // 探査機の印の読み方
  private readonly readout = document.getElementById('readout')!;
  private readonly line: Record<'place' | 'at' | 'ground' | 'scale', HTMLElement>;
  private readonly north: SVGElement;
  private chart: Charted | null = null;
  private places: readonly Place[] = [];
  private crafts: readonly Mission[] = []; // 名前でさがせる探査機
  private keyed: readonly Mission[] = []; // 印の読み方に、いま並べている探査機
  private stars: readonly Find[] | null = null;
  private entries: Entry[] = [];
  private layer: Layer | null = null;
  private key: Legend | null = null; // 書いてある凡例
  private readonly kinds = document.getElementById('rock-keys')!; // 名前と色を並べる凡例
  private keyedBy: Keyed | null = null; // 書いてある、名前と色の凡例
  private readonly leaps = document.getElementById('jumps')!; // 日付を、季節の変わり目へ移すボタン
  private jumps: readonly Jump[] | null = null;

  constructor(private readonly cb: Callbacks) {
    for (const button of this.toggles) button.addEventListener('click', () => { button.blur(); this.flip(button.dataset.view as keyof Views); });
    this.find.addEventListener('submit', (e) => { e.preventDefault(); this.search(); });
    this.words.addEventListener('input', (e) => { if (!(e instanceof InputEvent) || e.inputType === 'insertReplacementText') this.search(true); }); // 候補から選んだ
    this.words.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') this.words.blur(); });
    this.words.addEventListener('keyup', (e) => e.stopPropagation());
    this.button.addEventListener('click', () => { this.button.blur(); this.open(true); });
    for (const [id, run] of [['ruler-btn', cb.onRuler], ['link-btn', cb.onLink], ['picture-btn', cb.onPicture], ['count-btn', cb.onCount]] as const) {
      const button = document.getElementById(id)!;
      button.addEventListener('click', () => { button.blur(); this.open(false); run(); });
    }
    document.getElementById('map-close')!.addEventListener('click', () => this.open(false));
    const part = (name: string) => this.readout.querySelector<HTMLElement>(`.ro-${name}`)!;
    this.line = { place: part('place'), at: part('at'), ground: part('ground'), scale: part('scale') };
    this.north = this.readout.querySelector('svg')!;
    this.paint();
  }

  // 狭い画面で、道具を開け閉めする
  open(on: boolean): void {
    document.body.classList.toggle('map-open', on);
  }

  // 近くにいる惑星や、降りている地表の欄を出す。離れているときや、緯度と経度のない地表では null。
  // crafts は、位置の分かっている探査機。stars は、名前でさがせる星。星空が見えない所では null。off なら、欄ごと隠す
  use(chart: Charted | null, places: readonly Place[], crafts: readonly Mission[], stars: readonly Find[] | null, off: boolean): void {
    this.panel.classList.toggle('hidden', off);
    this.button.classList.toggle('hidden', off);
    this.panel.classList.toggle('bare', !chart && !stars);
    this.panel.classList.toggle('starry', !chart && !!stars);
    put(this.button, chart ? '地図' : stars ? '星空' : '記録');
    if (off || (!chart && !stars && this.chart)) this.open(false);
    this.explain(chart?.legend ?? null);
    this.sort(chart?.keyed ?? null);
    this.turn(chart?.jumps ?? null);
    if (chart === this.chart && (chart?.layer ?? null) === this.layer && places === this.places && crafts === this.crafts && stars === this.stars) return;
    if (chart !== this.chart) {
      this.words.value = '';
      this.views.spin = false;
    }
    if (chart !== this.chart || chart?.layer !== this.layer) this.views.year = false;
    this.chart = chart;
    this.layer = chart?.layer ?? null;
    document.getElementById('count-btn')!.hidden = !(chart && chart.unit > 1 && /^(moon|mercury|mars)$/.test(chart.kind));
    if (chart) this.layers.replaceChildren(...chart.layers.map((layer) => {
      const button = document.createElement('button');
      button.textContent = chart.nameOf(layer);
      button.setAttribute('aria-pressed', String(layer === chart.layer));
      button.addEventListener('click', () => { button.blur(); this.cb.onLayer(layer); });
      return button;
    }));
    if (places !== this.places || crafts !== this.crafts || stars !== this.stars) this.list(places, crafts, stars);
    this.paint();
  }

  // さがせる物を並べる
  private list(places: readonly Place[], crafts: readonly Mission[], stars: readonly Find[] | null): void {
    [this.places, this.crafts, this.stars] = [places, crafts, stars];
    this.entries = [
      ...places.map((place): Entry => ({
        words: place.famous ? `${place.title} (${place.name})` : place.name, short: [place.title, place.name], listed: true, run: () => this.cb.onFind(place),
      })),
      ...crafts.map((one): Entry => ({ words: one.name, short: [one.id.replace(/[-/]/g, ' ')], listed: true, run: () => this.cb.onCraft(one) })),
      ...(stars ?? []).map((star): Entry => ({ words: star.words, short: star.also, listed: star.listed, run: () => this.cb.onGaze(star) })),
    ];
    this.names.replaceChildren(...this.entries.filter(({ listed }) => listed).map(({ words }) => {
      const option = document.createElement('option');
      option.value = words;
      return option;
    }));
    this.find.classList.toggle('hidden', this.entries.length === 0);
    const kinds = [...(places.length ? ['地名'] : []), ...(crafts.length ? ['探査機'] : []), ...(stars?.length ? ['星'] : [])];
    this.words.placeholder = this.words.ariaLabel = `${kinds.length > 1 ? kinds.join(kinds.length > 2 ? '・' : 'や') : kinds[0] === '星' ? '星や星座' : kinds[0] ?? '地名'}をさがす`;
  }

  // 色の凡例を書く。目盛りは、いちばん右のものにだけ単位を付ける
  private explain(legend: Legend | null): void {
    if (legend === this.key) return;
    this.key = legend;
    this.legend.classList.toggle('hidden', !legend);
    if (!legend) return;
    const { colors, ticks, unit } = legend;
    const bar = document.createElement('i');
    bar.style.background = `linear-gradient(90deg, ${colors.map(([value, color]) => `${color} ${this.along(value)}`).join(', ')})`;
    const digits = Math.max(...ticks.map((tick) => (String(tick).split('.')[1] ?? '').length));
    this.legend.replaceChildren(bar, ...ticks.map((tick, i) => {
      const label = document.createElement('span');
      label.textContent = number(tick, digits) + (i === ticks.length - 1 ? unit === '°' ? unit : ` ${unit}` : '');
      label.style.left = this.along(tick);
      return label;
    }), this.now);
    if (legend.note) {
      const note = document.createElement('em');
      note.textContent = legend.note;
      this.legend.append(note);
    }
  }

  // 名前と色を並べる凡例を書く。押すと、そこだけを塗る
  private sort(keyed: Keyed | null): void {
    if (keyed === this.keyedBy) return;
    this.keyedBy = keyed;
    this.kinds.classList.toggle('hidden', !keyed);
    if (!keyed) return;
    this.kinds.dataset.by = keyed.by;
    const note = document.createElement('em');
    note.textContent = keyed.note;
    this.kinds.replaceChildren(...keyed.items.map(({ name, color, more }, i) => {
      const [button, chip] = [document.createElement('button'), document.createElement('i')];
      chip.style.background = color;
      button.append(chip, name);
      button.title = more;
      button.setAttribute('aria-pressed', String(i === keyed.chosen));
      button.addEventListener('click', () => { button.blur(); this.chart?.choose?.(i); });
      return button;
    }), note);
  }

  // 季節の変わり目の、名前と日付を書く。押すと、その日へ移る
  private turn(jumps: readonly Jump[] | null): void {
    if (jumps === this.jumps) return;
    this.jumps = jumps;
    this.leaps.classList.toggle('hidden', !jumps);
    if (!jumps) return;
    const title = document.createElement('em');
    title.textContent = '北半球の季節の変わり目へ、日付を移す';
    this.leaps.replaceChildren(title, ...jumps.map((jump) => {
      const [button, day] = [document.createElement('button'), document.createElement('small')];
      day.textContent = jump.more;
      button.append(jump.name, day);
      button.disabled = jump.at === null;
      button.setAttribute('aria-pressed', String(jump.now));
      button.addEventListener('click', () => { button.blur(); this.cb.onJump(jump); });
      return button;
    }));
  }

  private along(value: number): string {
    const { low, high } = this.key!;
    return `${(100 * Math.min(1, Math.max(0, (value - low) / (high - low)))).toFixed(1)}%`;
  }

  flip(view: keyof Views): void {
    this.views[view] = !this.views[view];
    if (view === 'spin' || view === 'year') this.views[view === 'spin' ? 'year' : 'spin'] = false;
    this.paint();
  }

  // いる所で使える切り替えか
  usable(view: keyof Views): boolean {
    if (SKY_VIEWS.includes(view)) return this.stars !== null;
    return !!this.chart?.views.includes(view) && (view !== 'names' || this.places.length > 0);
  }

  // 使えない切り替えは隠す
  private paint(): void {
    for (const button of this.toggles) {
      const view = button.dataset.view as keyof Views;
      button.setAttribute('aria-pressed', String(this.views[view]));
      button.classList.toggle('hidden', !this.usable(view));
    }
    const keyed = this.views.craft && this.usable('craft') && crafts() !== null;
    this.keys.classList.toggle('hidden', !keyed);
    if (keyed && this.keyed !== this.crafts) this.keys.replaceChildren(...markKeys(this.keyed = this.crafts));
  }

  // 次の種類の地図
  next(): void {
    if (!this.chart) return;
    const { layers, layer } = this.chart;
    this.cb.onLayer(layers[(layers.indexOf(layer) + 1) % layers.length]);
  }

  private search(exact = false): void {
    const typed = this.words.value.trim();
    const words = plain(typed);
    if (!words) return;
    const among = (match: (name: string) => boolean) => this.entries.find((one) => (one.keys ??= [one.words, ...one.short].map(plain)).some(match));
    const entry = this.entries.find((one) => one.words === typed)
      ?? (exact ? undefined : among((name) => name === words) ?? among((name) => name.startsWith(words)) ?? among((name) => name.includes(words)));
    if (entry) {
      this.words.blur();
      this.open(false);
      entry.run();
    } else if (!exact) {
      this.words.select();
      this.cb.onMiss(typed);
    }
  }

  // 照準の先の地点。perKm は、そこでの1kmの長さ(px)で、north は、画面での北の向き(真上から右へ回る角度、ラジアン)
  read(at: Readout | null, named: Named | null, perKm: number, north: number): void {
    this.readout.classList.toggle('off', !at);
    this.readout.classList.toggle('inside', !!at?.inside);
    this.readout.classList.toggle('field', !!at?.field);
    this.readout.classList.toggle('told', !!(at?.rock ?? at?.sun) && !at?.craft);
    this.steady();
    if (!at) {
      this.now.style.display = 'none';
      put(this.grain, '');
      return put(this.line.at, this.chart ? AIM : AIM_SKY);
    }
    const { height, slope, grain, layer, inside, field, craft, rock, sun } = at;
    const shell = inside && INSIDES[this.chart!.kind].shells[inside.shell];
    put(this.line.place, craft ? `${craft.name}${named ? `(${(named.around ?? named.place).title})` : ''}` : shell?.name ?? layer?.name ?? (named ? titleOf(named) : this.places.length ? NAMELESS : ''));
    this.line.place.classList.toggle('none', !named && !layer && !shell && !craft);
    if (shell) this.line.place.style.borderColor = STUFF[shell.stuff].color;
    const landed = this.chart!.unit < 1;
    const digits = layer ? 2 : landed ? 4 : digitsOf(at);
    const high = height === null ? '' : `標高 ${landed ? `${number(height)} m` : `${number(height / 1000, digits)} km`}`;
    const spot = craft ? craftSpot(craft) : spotText(at, digits);
    put(this.line.at, inside ? `深さ ${within(inside.depth, inside.depth + inside.r)} 中心から ${within(inside.r, inside.depth + inside.r)}` : landed || craft || !high ? spot : `${spot} ${high}`);
    const unit = rock && unitParts(this.chart!.kind, rock.unit);
    const told = unit ?? sun?.lines; // 塗ってある色を添えて、何行かで書く物
    if (told && !craft) {
      putParts(this.line.ground, told);
      this.line.ground.style.borderColor = (rock ?? sun)!.color ?? 'rgba(169, 189, 221, 0.35)';
    } else put(this.line.ground, inside ? `圧力 ${pressure(inside.pressure)}(${atmospheres(inside.pressure)})\n密度 ${three(inside.density)} g/cm³ 重力 ${three(inside.gravity)} m/s²` : craft ? `${crafts()!.markText(craft)}${unit ? `\n${unit[0]}` : high && `\n${high}`}` : layer?.bars
      ?? (field ? `磁場 ${strength(field.size, field.unit)}\n伏角 ${dipText(field.dip)} 偏角 ${turnText(field.turn)}` : landed ? `${high}${slope === undefined ? '' : ` 傾き ${number(slope)}°`}` : ''));
    put(this.grain, shell ? `${shell.what}${shell.heat ? `。温度 ${shell.heat}` : ''}` : rock && !craft ? rock.unit?.what ?? rocks()!.sheetOf(this.chart!.kind)!.gap ?? '' : [at.note, at.note && (craft || field || isDrawn(this.chart!.layer)) ? '' : grainText(this.chart!, grain)].filter(Boolean).join('\n'));
    const { long, px } = rule(perKm, 110);
    this.measure(length(long), px, north);
    this.line.scale.classList.remove('none');
    const value = this.key?.value(at) ?? null;
    this.now.style.display = value === null ? 'none' : '';
    if (value !== null) this.now.style.left = this.along(value);
  }

  // 探査機の印を出している間は、読む物が替わっても、読み取りを同じ所に出す
  private steady(): void {
    this.readout.classList.toggle('craft', this.views.craft && this.usable('craft'));
  }

  // 照準の先の、空の様子。perDegree は、そこでの1度の長さ(px)
  readSky({ title, facts, spot, note }: Sight, perDegree: number, north: number): void {
    this.readout.classList.remove('off', 'inside', 'field', 'told');
    this.steady();
    put(this.line.place, title);
    this.line.place.classList.remove('none');
    put(this.line.at, facts || spot);
    put(this.line.ground, facts ? spot : '');
    put(this.grain, note);
    const { long, px } = rule(perDegree, 110);
    this.measure(`${number(long)}°`, px, north);
    this.line.scale.classList.toggle('none', !spot);
    this.now.style.display = 'none';
  }

  // 長さの目安と、北の向き
  private measure(text: string, px: number, north: number): void {
    this.line.scale.querySelector('i')!.style.width = `${px.toFixed(0)}px`;
    put(this.line.scale.querySelector('b')!, text);
    this.north.style.rotate = `${north.toFixed(2)}rad`;
  }
}
