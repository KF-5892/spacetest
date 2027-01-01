import type { Named, Place } from '../sky/names';
import type { Charted, Layer, Legend, Readout, Views } from '../world/charted';
import { rule } from './picture';
import { about, length, number, spotText } from './words';

// 惑星と地表の地図の欄(FR-72): 照準の先の読み取り、地図の種類と重ねるものの切り替え、地名の検索、色の凡例

interface Callbacks {
  onLayer(layer: Layer): void;
  onFind(place: Place): void;
  onRuler(): void; // 2点の間を測る
  onLink(): void;
  onPicture(): void;
}

const AIM = '照準を合わせた所の、緯度と経度を読めます';
const NAMELESS = '名前の付いていない所';

export function titleOf({ place, around, near }: Named): string {
  const { size } = place;
  const long = size >= 1 ? `${number(size)} km` : size >= 0.01 ? `${Math.round(1000 * size)} m` : '';
  if (around) return `${around.title} (${place.title}${near ? ' 付近' : long && ` ${long}`})`;
  const name = `${place.title}${place.type && !place.title.includes(place.type) && !(place.famous && place.type.startsWith('(')) ? ` ${place.type}` : ''}`;
  return near ? `${name}(${long})付近` : `${name}${long && ` ${long}`}`;
}

function put(node: Element, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

export class MapTools {
  readonly views: Views = { names: true, grid: false, plain: false, spin: false };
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
  private readonly readout = document.getElementById('readout')!;
  private readonly line: Record<'place' | 'at' | 'ground' | 'scale', HTMLElement>;
  private readonly north: SVGElement;
  private chart: Charted | null = null;
  private places: readonly Place[] = [];
  private layer: Layer | null = null;
  private key: Legend | null = null; // 書いてある凡例

  constructor(private readonly cb: Callbacks) {
    for (const button of this.toggles) button.addEventListener('click', () => { button.blur(); this.flip(button.dataset.view as keyof Views); });
    this.find.addEventListener('submit', (e) => { e.preventDefault(); this.search(); });
    this.words.addEventListener('input', (e) => { if (!(e instanceof InputEvent) || e.inputType === 'insertReplacementText') this.search(true); }); // 候補から選んだ
    this.words.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') this.words.blur(); });
    this.words.addEventListener('keyup', (e) => e.stopPropagation());
    this.button.addEventListener('click', () => { this.button.blur(); this.open(true); });
    for (const [id, run] of [['ruler-btn', cb.onRuler], ['link-btn', cb.onLink], ['picture-btn', cb.onPicture]] as const) {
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

  // 近くにいる惑星や、降りている地表の欄を出す。離れているときや、緯度と経度のない地表では null。off なら、欄ごと隠す
  use(chart: Charted | null, places: readonly Place[], off: boolean): void {
    this.panel.classList.toggle('hidden', off);
    this.button.classList.toggle('hidden', off);
    this.panel.classList.toggle('bare', !chart);
    put(this.button, chart ? '地図' : '記録');
    if (off || (!chart && this.chart)) this.open(false);
    if (chart) this.explain(chart.legend);
    if (chart && chart === this.chart && chart.layer === this.layer && places === this.places) return;
    if (chart !== this.chart) {
      this.words.value = '';
      this.views.spin = false;
    }
    this.chart = chart;
    if (!chart) return;
    this.layer = chart.layer;
    this.layers.replaceChildren(...chart.layers.map((layer) => {
      const button = document.createElement('button');
      button.textContent = chart.nameOf(layer);
      button.setAttribute('aria-pressed', String(layer === chart.layer));
      button.addEventListener('click', () => { button.blur(); this.cb.onLayer(layer); });
      return button;
    }));
    if (places !== this.places) {
      this.places = places;
      this.names.replaceChildren(...places.map((place) => {
        const option = document.createElement('option');
        option.value = place.famous ? `${place.title} (${place.name})` : place.name;
        return option;
      }));
    }
    this.find.classList.toggle('hidden', places.length === 0);
    this.paint();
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

  private along(value: number): string {
    const { low, high } = this.key!;
    return `${(100 * Math.min(1, Math.max(0, (value - low) / (high - low)))).toFixed(1)}%`;
  }

  flip(view: keyof Views): void {
    this.views[view] = !this.views[view];
    this.paint();
  }

  // 使えない切り替えは隠す
  private paint(): void {
    for (const button of this.toggles) {
      const view = button.dataset.view as keyof Views;
      button.setAttribute('aria-pressed', String(this.views[view]));
      button.classList.toggle('hidden', !this.chart?.views.includes(view) || (view === 'names' && this.places.length === 0));
    }
  }

  // 次の種類の地図
  next(): void {
    if (!this.chart) return;
    const { layers, layer } = this.chart;
    this.cb.onLayer(layers[(layers.indexOf(layer) + 1) % layers.length]);
  }

  private search(exact = false): void {
    const words = this.words.value.trim().toLowerCase();
    if (!words) return;
    const full = ({ title, name, famous }: Place) => (famous ? `${title} (${name})` : name).toLowerCase();
    const place = this.places.find((p) => full(p) === words) ?? (exact ? undefined
      : this.places.find((p) => p.title.toLowerCase() === words || p.name.toLowerCase() === words) ?? this.places.find((p) => full(p).includes(words)));
    if (place) {
      this.words.blur();
      this.cb.onFind(place);
    } else if (!exact) this.words.select();
  }

  // 照準の先の地点。perKm は、そこでの1kmの長さ(px)で、north は、画面での北の向き(真上から右へ回る角度、ラジアン)
  read(at: Readout | null, named: Named | null, perKm: number, north: number): void {
    this.readout.classList.toggle('off', !at);
    if (!at) return put(this.line.at, AIM);
    const { height, slope, grain, layer } = at;
    put(this.line.place, layer?.name ?? (named ? titleOf(named) : this.places.length ? NAMELESS : ''));
    this.line.place.classList.toggle('none', !named && !layer);
    const landed = this.chart!.unit < 1;
    const digits = layer ? 2 : landed ? 4 : 1;
    const high = height === null ? '' : `標高 ${landed ? `${number(height)} m` : `${number(height / 1000, 1)} km`}`;
    const spot = spotText(at, digits);
    put(this.line.at, landed || !high ? spot : `${spot} ${high}`);
    put(this.line.ground, layer?.bars ?? (landed ? `${high}${slope === undefined ? '' : ` 傾き ${number(slope)}°`}` : ''));
    put(this.grain, grain ? `細かさ: ${this.chart!.nameOf('look')} ${about(grain[0])}、標高 ${about(grain[1])}` : '');
    const { km, px } = rule(perKm, 110);
    this.line.scale.querySelector('i')!.style.width = `${px.toFixed(0)}px`;
    put(this.line.scale.querySelector('b')!, length(km));
    this.north.style.rotate = `${north.toFixed(2)}rad`;
    const value = this.key?.value(at) ?? null;
    this.now.style.display = value === null ? 'none' : '';
    if (value !== null) this.now.style.left = this.along(value);
  }
}
