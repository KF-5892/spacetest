import { MARGIN } from '../sky/patches';
import type { Mark } from '../sky/patches';
import { draw, make } from './figure';
import { number } from './words';

// ============================================================
// クレーターに印を付ける写真(FR-87)
//  - 写真は CSS で拡大して動かし、印は、上に重ねた SVG に描く。印の位置と大きさは、いつも km で持つので、拡大しても変わらない
//  - ふちから反対のふちへ滑らせると、円が付く。円をたたくと選べて、まわりの取っ手で大きさを、真ん中の取っ手で位置を直せる。
//    付けたばかりの円には、取っ手を出さない。すぐ隣に次の円を付けるときに、つかんでしまわないように
//  - 2本の指か、右のボタンのドラッグで、写真を動かす。「動かす」を選んでいる間は、1本の指でも動かせる
//  - 4×4のマスに分けて、1つずつ大きく写せる。見おえたマスは、覚えておく
// ============================================================

export interface BoardHost {
  changed(): void; // 印が、増えたか、変わったか、消えた
  looked(): void;  // 選んだ印か、見えている所が変わった
}

export const CELLS = 4; // 1辺を分ける数
export const ALL = (1 << (CELLS * CELLS)) - 1;
const MOST = 14;     // いちばん大きく写したときの倍率
const AROUND = 1.08; // マスのまわりを、少し入れて写す
const OFF = 13;      // 円のふちから取っ手までの間(px)
const PAST = 60;     // 戻せる回数

// 印の真ん中があるマス。枠の外なら-1
export function cellAt(x: number, y: number, side: number): number {
  const [i, j] = [Math.floor((x / side + 0.5) * CELLS), Math.floor((0.5 - y / side) * CELLS)];
  return i < 0 || j < 0 || i >= CELLS || j >= CELLS ? -1 : j * CELLS + i;
}
export const sizeText = (d: number): string => `${number(d, d < 10 ? 2 : 1)} km`;

interface Point {
  x: number;
  y: number;
}
// していること。from は、始めた所
type Act =
  | { kind: 'draw' | 'pan'; from: Point; last: Point }
  | { kind: 'shift' | 'size'; from: Point; last: Point; mark: Mark; begun: boolean };

export class Board {
  readonly root = make('div', '', 'board');
  marks: readonly Mark[] = [];
  picked = -1;
  moving = false; // 1本の指や左のボタンで、写真を動かすか
  cell = -1;      // 大きく写しているマス。全体なら-1
  seen = 0;       // 見おえたマス。1ビットが1マス
  private held = false; // 選んだ印に、取っ手を出しているか
  private samples: readonly Mark[] = [];
  private lost: ReadonlySet<Mark> = new Set(); // 見本のうち、見落とした物
  private counts: (mark: Mark) => boolean = () => true;
  private past: (readonly Mark[])[] = [];
  private picture: HTMLImageElement | HTMLCanvasElement | null = null;
  private side = 100;
  private smallest = 1;
  private readonly view = { x: 0, y: 0, zoom: 1 };
  private readonly size = { x: 1, y: 1 };
  private readonly fingers = new Map<number, Point>();
  private act: Act | null = null;
  private sought: Mark | null = null; // 順に見ている見本の印

  private readonly svg = draw('svg', { 'aria-hidden': 'true' }, this.root);
  private readonly world = draw('g', {}, this.svg);
  private readonly shade = draw('path', { class: 'shade', 'fill-rule': 'evenodd' }, this.world);
  private readonly frame = draw('path', { class: 'frame' }, this.world);
  private readonly theirs = draw('g', { class: 'theirs' }, this.world);
  private readonly mine = draw('g', { class: 'mine' }, this.world);
  private readonly grips = draw('g', { class: 'grips' }, this.svg);
  private readonly told = draw('text', { class: 'told' }, this.svg);
  private readonly scale = make('div', '', 'board-scale');
  private readonly map = make('div', '', 'board-map');
  private readonly note = make('p', '', 'board-note');

  constructor(private readonly host: BoardHost) {
    const { root, map } = this;
    root.tabIndex = 0;
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', 'クレーターの写真。Enter で真ん中に印を置き、矢印で動かし、＋と−で大きさを変え、Delete で消します。印を選んでいないときは、矢印で写真が動き、＋と−で拡大します');
    map.setAttribute('aria-hidden', 'true');
    map.append(...Array.from({ length: CELLS * CELLS }, () => make('i')));
    root.append(this.scale, map, this.note);
    root.addEventListener('pointerdown', (e) => this.down(e));
    root.addEventListener('pointermove', (e) => this.move(e));
    root.addEventListener('pointerup', (e) => this.up(e, false));
    root.addEventListener('pointercancel', (e) => this.up(e, true));
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    root.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomBy(Math.exp(-e.deltaY * (e.deltaMode ? 0.06 : e.ctrlKey ? 0.01 : 0.0018)), this.at(e));
    }, { passive: false });
    root.addEventListener('keydown', (e) => this.key(e));
    new ResizeObserver(() => this.fit()).observe(root);
  }

  // 新しい区画を写す
  open(side: number, marks: readonly Mark[], seen: number): void {
    [this.side, this.marks, this.seen, this.past] = [side, marks, seen, []];
    [this.picked, this.cell, this.samples, this.sought, this.act] = [-1, -1, [], null, null];
    Object.assign(this.view, { x: 0, y: 0, zoom: 1 });
    this.show(null, '写真を読み込んでいます…');
    this.redraw();
  }

  // 写真を替える。まだなければ、代わりに言葉を出す
  show(picture: HTMLImageElement | HTMLCanvasElement | null, note = ''): void {
    this.picture?.remove();
    this.picture = picture;
    if (picture) {
      picture.className = 'board-picture';
      if (picture instanceof HTMLImageElement) picture.draggable = false;
      this.root.prepend(picture);
    }
    this.note.textContent = note;
    this.paint();
  }

  // smallest は、数える大きさの下限。counts は、数に入れる印か
  rule(smallest: number, counts: (mark: Mark) => boolean): void {
    [this.smallest, this.counts] = [smallest, counts];
    this.redraw();
  }

  compare(samples: readonly Mark[], lost: readonly Mark[]): void {
    [this.samples, this.lost] = [samples, new Set(lost)];
    this.redraw();
  }

  get chosen(): Mark | null {
    return this.marks[this.picked] ?? null;
  }

  get zoomed(): boolean {
    return this.view.zoom > 1.001;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  // ---- 印 ----------------------------------------------------------------
  // 途中(取っ手を動かしている間)なら、戻せる所を増やさず、数え直しもさせない
  private put(marks: readonly Mark[], picked: number, midway = false): void {
    if (!midway) this.past.push(this.marks);
    if (this.past.length > PAST) this.past.shift();
    [this.marks, this.picked] = [marks, picked];
    this.redraw();
    if (midway) this.host.looked();
    else this.host.changed();
  }

  undo(): void {
    const before = this.past.pop();
    if (!before) return;
    [this.marks, this.picked] = [before, -1];
    this.redraw();
    this.host.changed();
  }

  clear(): void {
    this.put([], -1);
  }

  erase(): void {
    if (this.chosen) this.put(this.marks.filter((_, i) => i !== this.picked), -1);
  }

  // 選んだ印を書き替える
  change([x, y, d, skip]: Mark, midway = false): void {
    const { half, picked, side, smallest } = this;
    const at = [round(clamp(x, -half, half)), round(clamp(y, -half, half)), round(clamp(d, smallest / 10, side))] as const;
    this.put(this.marks.map((mark, i) => (i !== picked ? mark : skip ? [...at, skip] : at)), picked, midway);
  }

  grow(times: number): void {
    const { chosen } = this;
    if (chosen) this.change([chosen[0], chosen[1], chosen[2] * times, chosen[3]]);
  }

  pick(index: number): void {
    [this.picked, this.held] = [index, index >= 0];
    this.redraw();
    this.host.looked();
  }

  private add(x: number, y: number, d: number): void {
    this.held = false;
    this.put([...this.marks, [round(x), round(y), round(d)]], this.marks.length);
  }

  // ---- 見え方 ------------------------------------------------------------
  private get half(): number {
    return this.side * (0.5 + MARGIN);
  }

  // 1 km の長さ(px)
  private get perKm(): number {
    return (Math.min(this.size.x, this.size.y) / (2 * this.half)) * this.view.zoom;
  }

  private fit(): void {
    const { clientWidth, clientHeight } = this.root;
    if (!clientWidth || !clientHeight) return;
    [this.size.x, this.size.y] = [clientWidth, clientHeight];
    this.aim(this.view.x, this.view.y, this.view.zoom);
  }

  // 真ん中に写す所(km)と倍率を決める
  aim(x: number, y: number, zoom: number): void {
    const { view, size, half } = this;
    view.zoom = clamp(zoom, 1, MOST);
    const { perKm } = this;
    const [across, down] = [Math.max(0, half - size.x / 2 / perKm), Math.max(0, half - size.y / 2 / perKm)];
    [view.x, view.y] = [clamp(x, -across, across), clamp(y, -down, down)];
    this.paint();
    this.host.looked();
  }

  // at の下にある所を動かさずに、拡大する
  zoomBy(times: number, at: Point = { x: this.size.x / 2, y: this.size.y / 2 }): void {
    const held = this.spot(at);
    this.view.zoom = clamp(this.view.zoom * times, 1, MOST);
    this.hold(held, at);
  }

  // 写真の held(km)の所が、画面の at に来るようにする
  private hold(held: Point, at: Point): void {
    const { size, perKm } = this;
    this.aim(held.x - (at.x - size.x / 2) / perKm, held.y + (at.y - size.y / 2) / perKm, this.view.zoom);
  }

  whole(): void {
    [this.cell, this.sought] = [-1, null];
    this.aim(0, 0, 1);
    this.redraw();
  }

  // マスを1つ、大きく写す
  enter(cell: number): void {
    [this.cell, this.sought, this.picked] = [cell, null, -1];
    const wide = this.side / CELLS;
    this.aim(((cell % CELLS) + 0.5) * wide - this.side / 2, this.side / 2 - (Math.floor(cell / CELLS) + 0.5) * wide, (2 * this.half) / (wide * AROUND));
    this.redraw();
  }

  // 1つの印を、大きく写す
  visit(mark: Mark): void {
    const [x, y, d] = mark;
    [this.cell, this.sought] = [-1, mark];
    this.aim(x, y, clamp((2 * this.half) / (7 * d), 1, 8));
    this.redraw();
  }

  private at({ clientX, clientY }: MouseEvent): Point {
    const { left, top } = this.root.getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  }

  // 画面の点の、写真の上での位置(km)
  private spot({ x, y }: Point): Point {
    const { view, size, perKm } = this;
    return { x: view.x + (x - size.x / 2) / perKm, y: view.y - (y - size.y / 2) / perKm };
  }

  private screen(x: number, y: number): Point {
    const { view, size, perKm } = this;
    return { x: size.x / 2 + (x - view.x) * perKm, y: size.y / 2 - (y - view.y) * perKm };
  }

  // 見え方に合わせて、写真と印を置き直す
  private paint(): void {
    const { picture, perKm, half, svg, size } = this;
    const corner = this.screen(-half, half);
    const middle = this.screen(0, 0);
    if (picture) {
      const wide = picture instanceof HTMLImageElement ? picture.naturalWidth : picture.width;
      picture.style.transform = `translate(${corner.x}px, ${corner.y}px) scale(${(2 * half * perKm) / wide})`;
    }
    svg.setAttribute('viewBox', `0 0 ${size.x} ${size.y}`);
    this.world.setAttribute('transform', `translate(${middle.x} ${middle.y}) scale(${perKm} ${-perKm})`);
    this.paintGrips();
    this.paintScale();
  }

  // ものさしと、数える下限の大きさの円
  private paintScale(): void {
    const { perKm, scale, size: { x, y }, smallest } = this;
    const long = [500, 200, 100, 50, 20, 10, 5, 2, 1].find((km) => km * perKm < Math.min(110, 0.28 * Math.min(x, y))) ?? 0.5;
    const ring = smallest * perKm;
    const bar = make('span', `${number(long, long < 1 ? 1 : 0)} km`);
    bar.style.width = `${long * perKm}px`;
    const size = make('i');
    size.style.width = size.style.height = `${ring}px`;
    const words = make('b', `下限 ${number(smallest, smallest % 1 ? 1 : 0)} km`);
    scale.replaceChildren(...(ring < 90 ? [size, words] : []), bar);
  }

  private paintGrips(): void {
    const { grips, told, chosen, act } = this;
    grips.replaceChildren();
    const drawn = act?.kind === 'draw' ? this.drawn(act.from, act.last) : null;
    const shown = drawn ?? chosen;
    told.textContent = shown && (drawn || act) ? sizeText(shown[2]) : '';
    if (!shown) return;
    const { x, y } = this.screen(shown[0], shown[1]);
    const r = (shown[2] / 2) * this.perKm;
    told.setAttribute('x', String(clamp(x, 40, this.size.x - 40)));
    told.setAttribute('y', String(y - r - 22 > 14 ? y - r - 22 : y + r + 34));
    if (drawn) {
      draw('circle', { cx: x, cy: y, r, class: 'halo' }, grips);
      draw('circle', { cx: x, cy: y, r, class: `line${drawn[2] < this.smallest ? ' off' : ''}` }, grips);
      return;
    }
    if (!this.held) return;
    for (const [dx, dy] of WAYS) {
      draw('path', { class: 'stem', d: `M${x + dx * r} ${y + dy * r}l${dx * OFF} ${dy * OFF}` }, grips);
      draw('circle', { class: 'grip', cx: x + dx * (r + OFF), cy: y + dy * (r + OFF), r: 5.5 }, grips);
    }
    draw('path', { class: 'centre', d: `M${x - 5} ${y}h10M${x} ${y - 5}v10` }, grips);
  }

  // 印と枠を描き直す
  private redraw(): void {
    const { side, half, cell, mine, theirs } = this;
    const square = (x: number, y: number, wide: number) => `M${x} ${y}h${wide}v${wide}h${-wide}z`;
    const wide = side / CELLS;
    const inner = cell < 0 ? square(-side / 2, -side / 2, side) : square((cell % CELLS) * wide - side / 2, side / 2 - (Math.floor(cell / CELLS) + 1) * wide, wide);
    this.shade.setAttribute('d', square(-half, -half, 2 * half) + inner);
    this.frame.setAttribute('d', inner);
    mine.replaceChildren();
    this.marks.forEach((mark, i) => circle(mine, mark, `${this.counts(mark) ? '' : 'off'}${mark[3] ? ' skip' : ''}${i === this.picked ? ' picked' : ''}`));
    theirs.replaceChildren();
    for (const mark of this.samples) circle(theirs, mark, `${mark[3] ? 'skip' : ''}${this.lost.has(mark) ? ' lost' : ''}${mark === this.sought ? ' sought' : ''}`);
    this.map.hidden = cell < 0;
    [...this.map.children].forEach((one, i) => { one.className = `${this.seen & (1 << i) ? 'seen' : ''}${i === cell ? ' now' : ''}`; });
    this.paintGrips();
    this.paintScale();
  }

  // ---- 操作 --------------------------------------------------------------
  // 2点を、向かい合うふちとする円
  private drawn(a: Point, b: Point): [x: number, y: number, d: number] {
    const [from, to] = [this.spot(a), this.spot(b)];
    return [(from.x + to.x) / 2, (from.y + to.y) / 2, Math.hypot(to.x - from.x, to.y - from.y)];
  }

  // 選んだ印の、つかんだ取っ手
  private grip(at: Point, reach: number): 'shift' | 'size' | null {
    const { chosen } = this;
    if (!chosen || !this.held) return null;
    const { x, y } = this.screen(chosen[0], chosen[1]);
    const r = (chosen[2] / 2) * this.perKm + OFF;
    const near = Math.min(...WAYS.map(([dx, dy]) => Math.hypot(at.x - x - dx * r, at.y - y - dy * r)));
    const middle = Math.hypot(at.x - x, at.y - y);
    if (Math.min(near, middle) > reach) return null;
    return near < middle ? 'size' : 'shift';
  }

  private down(e: PointerEvent): void {
    if (this.note.textContent || e.button === 1) return;
    const at = this.at(e);
    this.fingers.set(e.pointerId, at);
    try { this.root.setPointerCapture(e.pointerId); } catch { /* もう離れた指 */ }
    if (this.fingers.size > 1) { // 2本目の指が触れたら、付けかけの円はやめて、写真を動かす
      if (this.act && 'begun' in this.act && this.act.begun) this.undo();
      this.act = null;
      this.paintGrips();
      return;
    }
    const grip = e.button ? null : this.grip(at, e.pointerType === 'mouse' ? 12 : 22);
    if (grip) this.act = { kind: grip, from: at, last: at, mark: this.chosen!, begun: false };
    else this.act = { kind: this.moving || e.button ? 'pan' : 'draw', from: at, last: at };
  }

  private move(e: PointerEvent): void {
    const before = this.fingers.get(e.pointerId);
    if (!before) return;
    const at = this.at(e);
    if (this.fingers.size > 1) {
      const other = [...this.fingers].find(([id]) => id !== e.pointerId)![1];
      const middle = { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 };
      const held = this.spot(middle);
      this.view.zoom = clamp((this.view.zoom * Math.hypot(at.x - other.x, at.y - other.y)) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y)), 1, MOST);
      this.fingers.set(e.pointerId, at);
      this.hold(held, { x: (at.x + other.x) / 2, y: (at.y + other.y) / 2 });
      return;
    }
    this.fingers.set(e.pointerId, at);
    const { act } = this;
    if (!act) return;
    const [dx, dy] = [at.x - act.last.x, at.y - act.last.y];
    act.last = at;
    if (!('mark' in act)) {
      if (act.kind === 'draw') this.paintGrips();
      else if (this.moved(act, e)) this.aim(this.view.x - dx / this.perKm, this.view.y + dy / this.perKm, this.view.zoom);
    } else if (act.begun || this.moved(act, e)) {
      const [x, y, d, skip] = act.mark;
      const [east, north] = [(at.x - act.from.x) / this.perKm, (act.from.y - at.y) / this.perKm];
      const middle = this.screen(x, y);
      if (act.kind === 'shift') this.change([x + east, y + north, d, skip], act.begun);
      else this.change([x, y, (2 * Math.max(3, Math.hypot(at.x - middle.x, at.y - middle.y) - OFF)) / this.perKm, skip], act.begun);
      act.begun = true;
    }
  }

  private moved({ from, last }: Act, { pointerType }: PointerEvent): boolean {
    return Math.hypot(last.x - from.x, last.y - from.y) > (pointerType === 'mouse' ? 3 : 8);
  }

  private up(e: PointerEvent, stopped: boolean): void {
    const at = this.fingers.get(e.pointerId);
    this.fingers.delete(e.pointerId);
    const { act } = this;
    this.act = null;
    if (!at || !act) return;
    this.paintGrips();
    if ('begun' in act) {
      if (act.begun) this.host.changed();
    } else if (stopped) return;
    else if (!this.moved(act, e)) this.tap(at, e.pointerType === 'mouse' ? 6 : 14);
    else if (act.kind === 'draw') this.add(...this.drawn(act.from, at));
  }

  // たたいた所の円を選ぶ。重なっていれば、小さいほう
  private tap(at: Point, reach: number): void {
    const { x, y } = this.spot(at);
    let found = -1;
    this.marks.forEach((mark, i) => {
      if (Math.hypot(mark[0] - x, mark[1] - y) < mark[2] / 2 + reach / this.perKm && (found < 0 || mark[2] < this.marks[found][2])) found = i;
    });
    this.pick(found === this.picked && this.held ? -1 : found);
  }

  private key(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (e.code !== 'KeyZ' || e.altKey || e.shiftKey) return;
      e.preventDefault();
      return this.undo();
    }
    const { chosen, perKm, view } = this;
    const way = ARROWS[e.code];
    if (way) {
      const step = (chosen ? (e.shiftKey ? 12 : 2) : 40) / perKm;
      if (chosen) this.change([chosen[0] + way[0] * step, chosen[1] + way[1] * step, chosen[2], chosen[3]]);
      else this.aim(view.x + way[0] * step, view.y + way[1] * step, view.zoom);
    } else if (e.key === '+' || e.key === ';' || e.key === '=' || e.key === '-') {
      const more = e.key !== '-';
      if (chosen) this.grow(more ? 1.04 : 1 / 1.04);
      else this.zoomBy(more ? 1.25 : 0.8);
    } else if (e.code === 'Enter' || e.code === 'Space') {
      if (chosen) this.pick(-1);
      else this.add(view.x, view.y, Math.max(1.5 * this.smallest, 24 / perKm));
    } else if (e.code === 'Delete' || e.code === 'Backspace') this.erase();
    else if (e.key === '[' || e.key === ']') {
      const { length } = this.marks;
      if (length) this.pick((this.picked + (e.key === ']' ? 1 : this.picked < 0 ? length : length - 1)) % length);
    } else if (e.code === 'Escape' && chosen) this.pick(-1);
    else return;
    e.preventDefault();
  }
}

const WAYS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
const ARROWS: Record<string, readonly [number, number] | undefined> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const round = (value: number) => Math.round(1000 * value) / 1000;
function circle(into: Element, [x, y, d]: Mark, name: string): void {
  const at = { cx: x, cy: y, r: d / 2 };
  draw('circle', { ...at, class: 'halo' }, into);
  draw('circle', { ...at, class: `line ${name}`.trim() }, into);
}
