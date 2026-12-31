import type { Place, placeAt } from '../sky/names';
import type { Views } from '../world/region';
import { HEIGHT_COLORS, HEIGHT_RANGE, LAYER_NAMES } from '../world/mapped';
import type { Layer, MappedGlobe, Readout } from '../world/mapped';

// 惑星の地図の欄(FR-72): 照準の先の読み取り、地図の種類と重ねるものの切り替え、地名の検索、標高の凡例

interface Callbacks {
  onLayer(layer: Layer): void;
  onFind(place: Place): void;
}

const [LOW, HIGH] = HEIGHT_RANGE;
const TICKS = [-8, -4, 0, 4, 8, 12, 20]; // 凡例に書く標高(km)
const along = (km: number) => `${((100 * (km - LOW)) / (HIGH - LOW)).toFixed(1)}%`;
const minus = (text: string) => text.replace('-', '−');
const AIM = '照準を合わせた所の、緯度と経度を読めます';
const NAMELESS = '名前の付いていない所';

function title({ place, around }: ReturnType<typeof placeAt> & object): string {
  const size = place.size >= 1 ? ` ${Math.round(place.size).toLocaleString('ja-JP')} km` : '';
  if (around) return `${around.title} (${place.title}${size})`;
  return `${place.title}${place.type && !place.title.endsWith(place.type) ? ` ${place.type}` : ''}${size}`;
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
  private readonly readout = document.getElementById('readout')!;
  private readonly line: Record<'place' | 'at' | 'scale', HTMLElement>;
  private globe: MappedGlobe | null = null;
  private places: readonly Place[] = [];
  private layer: Layer | null = null;

  constructor(private readonly cb: Callbacks) {
    for (const button of this.toggles) button.addEventListener('click', () => { button.blur(); this.flip(button.dataset.view as keyof Views); });
    this.find.addEventListener('submit', (e) => { e.preventDefault(); this.search(); });
    this.words.addEventListener('input', (e) => { if (!(e instanceof InputEvent) || e.inputType === 'insertReplacementText') this.search(true); }); // 候補から選んだ
    this.words.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') this.words.blur(); });
    this.words.addEventListener('keyup', (e) => e.stopPropagation());
    this.legend.style.setProperty('--ramp', `linear-gradient(90deg, ${HEIGHT_COLORS.map(([km, color]) => `${color} ${along(km)}`).join(', ')})`);
    for (const km of TICKS) {
      const tick = document.createElement('span');
      tick.textContent = minus(km === 20 ? '20 km' : String(km));
      tick.style.left = along(km);
      this.legend.append(tick);
    }
    this.legend.append(this.now);
    this.button.addEventListener('click', () => { this.button.blur(); this.open(true); });
    document.getElementById('map-close')!.addEventListener('click', () => this.open(false));
    const part = (name: string) => this.readout.querySelector<HTMLElement>(`.ro-${name}`)!;
    this.line = { place: part('place'), at: part('at'), scale: part('scale') };
    this.paint();
  }

  // 狭い画面で、道具を開け閉めする
  open(on: boolean): void {
    document.body.classList.toggle('map-open', on);
  }

  // 近くにいる惑星の欄を出す。離れているときは null
  use(globe: MappedGlobe | null, places: readonly Place[]): void {
    this.panel.classList.toggle('hidden', !globe);
    this.button.classList.toggle('hidden', !globe);
    if (!globe) this.open(false);
    if (globe && globe === this.globe && globe.layer === this.layer && places === this.places) return;
    if (globe !== this.globe) {
      this.words.value = '';
      this.views.spin = false;
    }
    this.globe = globe;
    if (!globe) return;
    this.layer = globe.layer;
    this.layers.replaceChildren(...globe.layers.map((layer) => {
      const button = document.createElement('button');
      button.textContent = layer === 'look' && globe.kind === 'venus' ? '雲' : LAYER_NAMES[layer];
      button.setAttribute('aria-pressed', String(layer === globe.layer));
      button.addEventListener('click', () => { button.blur(); this.cb.onLayer(layer); });
      return button;
    }));
    this.legend.classList.toggle('hidden', globe.layer !== 'height');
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

  flip(view: keyof Views): void {
    this.views[view] = !this.views[view];
    this.paint();
  }

  // 使えない切り替えは隠す。地球は降りる場所に合わせて回るので、自転を早送りできない
  private paint(): void {
    for (const button of this.toggles) {
      const view = button.dataset.view as keyof Views;
      button.setAttribute('aria-pressed', String(this.views[view]));
      button.classList.toggle('hidden', (view === 'spin' && this.globe?.kind === 'earth') || (view === 'names' && this.places.length === 0));
    }
  }

  // 次の種類の地図
  next(): void {
    if (!this.globe) return;
    const { layers, layer } = this.globe;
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

  // 照準の先の地点。perKm は、そこでの1kmの長さ(px)
  read(at: Readout | null, named: ReturnType<typeof placeAt>, perKm: number): void {
    this.readout.classList.toggle('off', !at);
    if (!at) return put(this.line.at, AIM);
    put(this.line.place, named ? title(named) : this.places.length ? NAMELESS : '');
    this.line.place.classList.toggle('none', !named);
    const { lat, lon, height } = at;
    const high = height === null ? '' : ` 標高 ${minus((height / 1000).toFixed(1))} km`;
    put(this.line.at, `${lat < 0 ? '南緯' : '北緯'} ${Math.abs(lat).toFixed(1)}° ${lon < 0 ? '西経' : '東経'} ${Math.abs(lon).toFixed(1)}°${high}`);
    const step = 10 ** Math.floor(Math.log10(110 / perKm));
    const km = [5, 2, 1].map((n) => n * step).find((length) => length * perKm <= 110)!;
    (this.line.scale.firstElementChild as HTMLElement).style.width = `${(km * perKm).toFixed(0)}px`;
    put(this.line.scale.lastElementChild!, `${km.toLocaleString('ja-JP')} km`);
    if (this.layer === 'height') {
      this.now.style.display = height === null ? 'none' : '';
      this.now.style.left = along(Math.min(HIGH, Math.max(LOW, (height ?? 0) / 1000)));
    }
  }
}
