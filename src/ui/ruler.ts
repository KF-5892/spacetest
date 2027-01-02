import * as THREE from 'three';
import { BODIES, isSatellite } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import { toCsv } from '../sky/csv';
import { compass, figureOf, Path } from '../sky/geodesy';
import type { Charted, Spot } from '../world/charted';
import { saveCsv } from './save';
import { cut, drawSection, font, INK, sectionNote, shareAt, stopAt, stretchOf } from './section';
import type { Section } from './section';
import { number, span, spotText } from './words';

// ============================================================
// 2点の間を測る道具(FR-75)。距離・方位・標高差と、線に沿った断面を出す
//  - 点は、画面をクリックするか(指ではたたくか)、照準を合わせて決める
//  - 点は緯度と経度で覚えるので、宇宙で引いた線を、同じ天体に降りてからも見られる。降りると、細かい標高で測り直す
// ============================================================

const DOTS = 128;      // 線を描くときに、間をつなぐ点の数
const REFRESH = 0.25;  // 線のどこが地形に隠れるかを調べ直す間隔(秒)
const SVG = 'http://www.w3.org/2000/svg';
const ZERO: Partial<Record<BodyKind, string>> = { // 標高の0とする面
  mercury: '半径2439.4 kmの球', venus: '半径6051.8 kmの球', earth: '海面', moon: '半径1737.4 kmの球', mars: '重力から決めた基準の面',
  phobos: '半径11.1 kmの球', enceladus: '形に合わせた楕円体(3つの半径が256.3・251.2・248.3 km)',
};

type Point = readonly [x: number, y: number];
interface Drawn { // 画面の上での線(CSSピクセル)
  seen: string;   // 見えている部分と、手前の地形に隠れた部分
  veiled: string;
  marks: (readonly [name: string, at: Point])[];
}

export interface Ruled {
  on: boolean;
  kind: BodyKind | null;
  ends: readonly Spot[]; // 決めた点。2つまで
  to: Spot | null;       // 線の終わり。選んでいる間は、照準やマウスの先
  km: number | null;
  section: Section | null;
}

const signed = (text: string) => (text.startsWith('−') ? text : `+${text}`);

export class Ruler {
  private readonly panel = document.getElementById('ruler')!;
  private readonly words = this.panel.querySelector('p')!;
  private readonly note = this.panel.querySelector('small')!;
  private readonly plot = this.panel.querySelector('canvas')!;
  private readonly opener = document.getElementById('ruler-btn')!;
  private readonly pinner = document.getElementById('ruler-pin')!;
  private readonly keeper = document.getElementById('ruler-csv')!;
  private readonly folder = document.getElementById('ruler-fold')!; // 断面図をたたんで、景色を広く見せるボタン
  private readonly layer = document.getElementById('ruler-layer')!;
  private readonly lines = ['halo', 'veiled', 'seen'].map((name) => this.add('path', name));
  private readonly marks = [0, 1, 2].map(() => {
    const group = this.add('g', '');
    group.append(document.createElementNS(SVG, 'circle'), document.createElementNS(SVG, 'text'));
    group.children[0].setAttribute('r', '5');
    group.children[1].setAttribute('x', '9');
    group.children[1].setAttribute('y', '-7');
    group.style.display = 'none';
    return group;
  });

  private open = false;
  private chart: Charted | null = null;
  private kind: BodyKind | null = null; // 線を引いた天体
  private ends: Spot[] = [];            // 決めた点。2つまで
  private path: Path | null = null;     // 描いている線。終わりの点を選んでいる間は、照準やマウスの先まで
  private to: Spot | null = null;       // その終わり
  private dots: Spot[] = [];
  private hidden: boolean[] = [];
  private section: Section | null = null;
  private times = 1;                    // 断面図で、縦が横の何倍に伸びているか
  private traced: number | null = null; // 断面図でなぞっている所の割合
  private folded = false;               // 断面図をたたんでいるか
  private landed = false;               // 降りたばかりか
  private wait = 0;
  private aimed: Spot | null = null;
  private drawn: Drawn = { seen: '', veiled: '', marks: [] };
  private shape = '';                   // 断面図を描いたときの大きさと中身
  private readonly at = new THREE.Vector3();

  // link は、いまの景色を開き直せるリンク
  constructor(private readonly link: () => string) {
    const press = (button: Element, run: () => void) => button.addEventListener('click', () => { (button as HTMLElement).blur(); run(); });
    press(this.pinner, () => this.press());
    press(this.keeper, () => this.keep());
    press(this.folder, () => { this.folded = !this.folded; });
    press(document.getElementById('ruler-close')!, () => this.close());
    const trace = (e: PointerEvent) => { this.traced = shareAt(e.clientX - this.plot.getBoundingClientRect().left, this.plot.clientWidth); };
    this.plot.addEventListener('pointerdown', trace);
    this.plot.addEventListener('pointermove', trace);
    this.plot.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.traced = null; }); // 指では、離したあとも残す
  }

  private add(tag: string, name: string): SVGElement {
    const node = document.createElementNS(SVG, tag);
    if (name) node.setAttribute('class', name);
    this.layer.append(node);
    return node;
  }

  get active(): boolean {
    return this.open && this.chart !== null;
  }

  // 点を選んでいる途中か
  get choosing(): boolean {
    return this.active && this.ends.length < 2;
  }

  // 測った線。リンクに入れる
  get line(): readonly [Spot, Spot] | null {
    return this.open && this.ends.length === 2 ? [this.ends[0], this.ends[1]] : null;
  }

  // 実習(FR-84)で読む値
  get state(): Ruled {
    const { active, kind, ends, to, path, profile } = this;
    return { on: active, kind, ends, to, km: path?.km ?? null, section: profile?.waits ? null : profile }; // 細かい標高が届くまでは、値を記録させない
  }

  start(): void {
    this.open = true;
    this.restart();
  }

  close(): void {
    this.open = false;
    this.restart();
    this.clear();
  }

  private clear(): void {
    document.body.classList.remove('measuring', 'choosing', 'profiling');
    this.opener.setAttribute('aria-pressed', 'false');
    this.draw({ seen: '', veiled: '', marks: [] });
  }

  private restart(): void {
    this.ends = [];
    this.kind = this.chart?.kind ?? null;
    this.reach(null);
    this.section = null;
    this.traced = null;
  }

  // キーやボタンを押した。点を選んでいる間は照準の先に決め、測り終えていれば、はじめからやり直す
  press(): void {
    if (!this.open) this.start();
    else if (this.choosing) this.pin(this.aimed);
    else this.restart();
  }

  pin(spot: Spot | null): void {
    if (!this.choosing || !spot) return;
    this.ends.push({ lat: spot.lat, lon: spot.lon });
    if (this.ends.length === 2) this.measure();
  }

  // リンクに入っていた線を出す
  show(kind: BodyKind, line: readonly [Spot, Spot]): void {
    this.open = true;
    this.kind = kind;
    this.ends = [...line];
    this.measure();
  }

  // 近くにいる惑星や、降りている地表。離れているときは null。ほかの天体へ移るか、線の見えない所へ降りたら、線を消す
  use(chart: Charted | null): void {
    if (chart === this.chart) return;
    this.chart = chart;
    this.landed = chart !== null && chart.unit < 1;
    if (chart && this.kind && chart.kind !== this.kind) {
      if (this.ends.length) this.close();
      else this.kind = chart.kind;
    }
    if (chart && this.ends.length === 2) this.measure();
  }

  private measure(): void {
    this.reach(this.ends[1]);
    this.traced = null;
    this.slice();
  }

  private slice(): void {
    this.section = this.chart && this.path && this.path.km > 0 ? cut(this.chart, this.path) : null;
    this.shape = '';
  }

  // 始点から to まで線を張る
  private reach(to: Spot | null): void {
    const { kind, ends: [from] } = this;
    this.path = kind && from && to ? new Path(kind, from, to) : null;
    this.to = this.path && to;
    this.dots = this.path ? Array.from({ length: DOTS + 1 }, (_, i) => this.path!.at(i / DOTS)) : [];
    this.wait = 0;
  }

  // aimed は照準の先、pointed はマウスの先(指では照準の先)
  update(dt: number, camera: THREE.PerspectiveCamera, view: THREE.Vector2, aimed: Spot | null, pointed: Spot | null): void {
    const { chart, ends } = this;
    this.aimed = aimed;
    if (!this.open || !chart) return this.clear();
    document.body.classList.add('measuring');
    this.opener.setAttribute('aria-pressed', 'true');
    document.body.classList.toggle('choosing', this.choosing);
    if (ends.length === 1) this.reach(pointed);
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = REFRESH;
      const faced = this.dots.map((spot) => chart.find(spot, camera.position, this.at) > 0);
      if (this.landed && faced.length && !faced.includes(true)) return this.close();
      this.landed = false;
      this.hidden = this.dots.map((spot, i) => {
        if (!faced[i] || !chart.hides) return false;
        chart.find(spot, camera.position, this.at);
        return chart.hides(this.at, camera.position);
      });
      if (ends.length === 2 && (this.section?.lacks ?? chart.layers.includes('height'))) this.slice(); // 標高は、あとから届く
    }
    this.draw(this.trace(chart, camera, view));
    this.write(chart);
  }

  // ---- 線 ----

  private trace(chart: Charted, camera: THREE.PerspectiveCamera, view: THREE.Vector2): Drawn {
    const { at } = this;
    const [sx, sy] = [camera.projectionMatrix.elements[0], camera.projectionMatrix.elements[5]];
    const near = -camera.near;
    const flat = ({ x, y, z }: { x: number; y: number; z: number }): Point => [(0.5 - (0.5 * sx * x) / z) * view.x, (0.5 + (0.5 * sy * y) / z) * view.y];
    // カメラから見た位置。裏側や、描ける範囲の外なら null
    const see = (spot: Spot) => (chart.find(spot, camera.position, at) > 0 ? at.clone().applyMatrix4(camera.matrixWorldInverse) : null);
    const paths = { seen: '', veiled: '' };
    let last: THREE.Vector3 | null = null;
    let pen = ''; // いま線を引いている種類
    this.dots.forEach((spot, i) => {
      const here = see(spot);
      if (here && last && (here.z < near || last.z < near)) {
        const kind = this.hidden[i] || this.hidden[i - 1] ? 'veiled' : 'seen';
        // カメラの後ろに出る分は、手前の面で切る
        const cutAt = (from: THREE.Vector3, to: THREE.Vector3) => (from.z < near ? from : from.clone().lerp(to, (from.z - near) / (from.z - to.z)));
        const [a, b] = [flat(cutAt(last, here)), flat(cutAt(here, last))];
        const put = ([x, y]: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`;
        paths[kind] += pen === kind && last.z < near ? `L${put(b)}` : `M${put(a)}L${put(b)}`;
        pen = here.z < near ? kind : '';
      } else pen = '';
      last = here;
    });
    const marks: Drawn['marks'] = [];
    const mark = (name: string, spot: Spot) => {
      const here = see(spot);
      if (here && here.z < near) marks.push([name, flat(here)]);
    };
    this.ends.forEach((spot, i) => mark('AB'[i], spot));
    if (this.section && this.traced !== null) mark('', stopAt(this.section, this.traced));
    return { ...paths, marks };
  }

  private draw(drawn: Drawn): void {
    if (!drawn.marks.length && !this.drawn.marks.length && !drawn.seen && !this.drawn.seen && !drawn.veiled && !this.drawn.veiled) return;
    this.drawn = drawn;
    [drawn.seen, drawn.veiled, drawn.seen].forEach((d, i) => this.lines[i].setAttribute('d', d));
    this.marks.forEach((group, i) => {
      const mark = drawn.marks[i];
      group.style.display = mark ? '' : 'none';
      if (!mark) return;
      const [name, [x, y]] = mark;
      group.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      if (group.lastChild!.textContent !== name) group.lastChild!.textContent = name;
      group.setAttribute('class', name ? '' : 'traced');
    });
  }

  // 保存する画像に、線と印を描く
  paint(c: CanvasRenderingContext2D): void {
    const { seen, veiled, marks } = this.drawn;
    c.save();
    c.lineCap = c.lineJoin = 'round';
    for (const [d, color, width] of [[seen, 'rgba(2, 5, 12, 0.75)', 5], [veiled, 'rgba(255, 215, 94, 0.5)', 1.5], [seen, INK.line, 2.2]] as const) {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.setLineDash(d === veiled ? [2, 5] : []);
      c.stroke(new Path2D(d));
    }
    c.font = font(14, 700);
    for (const [name, [x, y]] of marks) {
      if (!name) continue;
      c.beginPath();
      c.arc(x, y, 5, 0, 2 * Math.PI);
      c.fillStyle = INK.line;
      c.strokeStyle = '#040a16';
      c.lineWidth = 2;
      c.fill();
      c.stroke();
      c.lineWidth = 4;
      c.strokeText(name, x + 9, y - 7);
      c.fillStyle = '#ffffff';
      c.fillText(name, x + 9, y - 7);
    }
    c.restore();
  }

  // ---- 言葉と断面図 ----

  private get fine(): boolean {
    return this.chart!.unit < 1;
  }

  // 測った値。1つずつが、途中で行の変わらないまとまり
  get values(): string[] {
    const { path, section } = this;
    if (!path) return [];
    const out = [span(path.km, this.fine), `${compass(path.bearing)}へ ${number(path.bearing)}°`];
    if (section) {
      const rise = section.stops[section.stops.length - 1].height - section.stops[0].height;
      out.push(`標高差 ${signed(Math.abs(rise) >= 2000 ? `${number(rise / 1000, 1)} km` : `${number(rise)} m`)}`);
    }
    return out;
  }

  // 断面図がまだない、またはない訳
  get lack(): string {
    const { chart } = this;
    if (chart?.layers.includes('height')) return '標高のデータを待っています';
    return chart && isSatellite(chart.kind) ? 'この衛星の標高のデータはないので、断面は出ません' : '固い地面がないので、断面は出ません';
  }

  get profile(): Section | null {
    return this.ends.length === 2 ? this.section : null;
  }

  private write(chart: Charted): void {
    const { ends, traced } = this;
    const tap = document.body.classList.contains('touch') ? 'たたいて' : 'クリックして';
    const parts = ends.length === 0 ? [`始点を${tap}ください`] : ends.length === 1 ? [...(this.path ? this.values : ['─']), `終点を${tap}ください`] : this.values;
    const text = parts.join('\n');
    if (this.words.dataset.text !== text) {
      this.words.dataset.text = text;
      this.words.replaceChildren(...parts.map((part, i) => {
        const node = document.createElement(i === 0 && ends.length ? 'b' : 'span');
        node.textContent = part;
        return node;
      }));
    }
    const button = this.pinner.firstChild!;
    const label = ends.length < 2 ? '照準で決める' : '測り直す';
    if (button.textContent !== label) button.textContent = label;
    const { profile } = this;
    this.panel.classList.toggle('cut', profile !== null);
    this.panel.classList.toggle('folded', this.folded);
    document.body.classList.toggle('profiling', profile !== null && !this.folded);
    this.folder.setAttribute('aria-expanded', String(!this.folded));
    if (profile) this.fill(profile, chart.kind === 'earth');
    const stop = profile && traced !== null ? stopAt(profile, traced) : null;
    const note = stop ? `Aから ${span(stop.km, this.fine)}: 標高 ${number(stop.height)} m(${spotText(stop, this.fine ? 4 : 1)})`
      : profile ? sectionNote(profile, this.times) : ends.length === 2 ? this.lack : '';
    if (this.note.textContent !== note) this.note.textContent = note;
  }

  // 断面図は、大きさか中身が変わったときだけ描き直す
  private fill(section: Section, sea: boolean): void {
    const { plot } = this;
    const [w, h, ratio] = [plot.clientWidth, plot.clientHeight, Math.min(3, window.devicePixelRatio)];
    const shape = [w, h, ratio, this.traced].join();
    if (shape === this.shape || !w || !h) return;
    this.shape = shape;
    [plot.width, plot.height] = [Math.round(w * ratio), Math.round(h * ratio)];
    const c = plot.getContext('2d')!;
    c.scale(ratio, ratio);
    this.times = stretchOf(section, [0, 0, w, h]);
    drawSection(c, section, [0, 0, w, h], this.traced, sea);
    plot.setAttribute('aria-label', `断面図。${this.values.join('、')}。${sectionNote(section, this.times)}`);
  }

  // ---- 保存 ----

  private keep(): void {
    const { profile, path, chart, kind } = this;
    if (!profile || !path || !chart || !kind) return;
    const { name, equator, across = equator, polar } = BODIES[kind];
    const shape = across === equator ? `赤道半径 ${equator} km・極半径 ${polar} km の回転楕円体` : `半径 ${equator}・${across}・${polar} km の楕円体(惑星の向き・進む向き・北極の向き)`;
    const [a, b] = [profile.stops[0], profile.stops[profile.stops.length - 1]];
    const note = (words: string) => [`# ${words}`];
    const day = new Date();
    void saveCsv(`cosmoliner-${kind}-section-${stamp(day)}.csv`, toCsv([
      note(`${name}の断面(コスモライナー)`),
      note(`A: ${spotText(a, 5)} 標高 ${number(a.height)} m`),
      note(`B: ${spotText(b, 5)} 標高 ${number(b.height)} m`),
      note(`距離 ${path.km.toFixed(3)} km、Aを出る向きは北から東へ ${path.bearing.toFixed(1)}度。${shape}の上で計算`),
      note(`緯度は${figureOf(kind).graphic ? '表面に垂直な向き' : '天体の中心'}から測った角度。標高の0は${ZERO[kind]}`),
      note(chart.credit),
      note(`この線を開くリンク: ${this.link()}`),
      ['Aからの距離(km)', '緯度(度。北が正)', '経度(度。東が正)', '標高(m)', '標高データの間隔(m)'],
      ...profile.stops.map(({ km, lat, lon, height, grain }) => [km.toFixed(4), lat.toFixed(5), lon.toFixed(5), height.toFixed(1), Math.round(grain)]),
    ]));
  }
}

// ファイルの名前に付ける日時
export const stamp = (day: Date): string => {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${day.getFullYear()}${two(day.getMonth() + 1)}${two(day.getDate())}-${two(day.getHours())}${two(day.getMinutes())}`;
};
