import { BODIES } from '../sky/bodies';
import { DAY, apparent, crossing, isInner, lapOf, litOf, meetingsOf, openOf, sizeOf } from '../sky/seen';
import type { Seen } from '../sky/seen';
import { draw, make } from './figure';
import { loadSkin, outlineOf, paint, poseOf } from './skyball';
import type { Skin } from './skyball';
import { RAD, brightSide, dateAt, monthDay } from './skyparts';
import type { Scene } from './skyparts';
import { number } from './words';

// ============================================================
// 「地球から見た惑星」の、形と大きさの図(FR-88)。望遠鏡で見た姿と、ひとめぐりする間の変わり方、衝や満月のたびの変わり方を、
// 実際の地図を写した円盤で見せる。円盤を選ぶと、その日時へ移る
// ============================================================

const { abs, acos, cos, max, min, round, sin } = Math;
const FAST = 0.2 * 86400; // これより速く時間を進めるときは、自転を止めて見せる(ちらつくので)
const LAPS: Partial<Record<Seen, number>> = { mars: 1, jupiter: 1, saturn: 3, uranus: 8, neptune: 10 }; // 衝のたびの姿を、いくつおきに並べるか

// 見かけの大きさ。1分角より大きければ、分角で
export const arcText = (seconds: number): string => (seconds >= 100 ? `${number(seconds / 60, 1)}′` : `${number(seconds, 1)}″`);

interface Item {
  date: number;
  button: HTMLButtonElement;
}

export class DiscView {
  readonly box = make('section', '', 'seen-disc');
  private readonly head = make('h3');
  private readonly frame = make('div', '', 'seen-frame');
  private readonly canvas = make('canvas');
  private readonly plot = draw('svg', { role: 'img' }, this.frame) as SVGSVGElement;
  private readonly note = make('p', '', 'seen-fine');
  private readonly strips = [0, 1].map(() => ({ head: make('h3'), row: make('div', '', 'seen-strip'), items: [] as Item[], made: '' }));
  private skin: Skin | null = null;
  private kind: Seen | null = null;
  private wide = 0;
  private held: number | null = null; // 自転を止めて見せているときの、真ん中の経度

  constructor(private readonly scene: Scene, private readonly fail: (words: string) => void) {
    this.frame.prepend(this.canvas);
    this.box.append(this.head, this.frame, this.note, ...this.strips.flatMap(({ head, row }) => [head, row]));
  }

  build(): void {
    const { kind } = this.scene;
    const { clientWidth } = this.box;
    if (!clientWidth) return;
    if (kind !== this.kind) {
      this.skin = null;
      this.held = null;
      loadSkin(kind, !document.body.classList.contains('touch')).then((skin) => {
        if (this.scene.kind !== kind) return;
        this.skin = skin;
        for (const strip of this.strips) strip.made = '';
        this.place(true);
      }, (error) => {
        console.warn('惑星の地図を読み込めませんでした', error);
        this.fail('惑星の地図を読み込めませんでした。通信を確かめて、もう一度開いてください');
      });
    }
    this.kind = kind;
    this.wide = clientWidth;
    for (const strip of this.strips) strip.made = '';
    this.place(true);
  }

  place(listing: boolean): void {
    const { clock: { date, rate }, kind, place } = this.scene;
    if (!this.wide || kind !== this.kind) return;
    this.disc(date, rate);
    if (!listing) return;
    this.head.textContent = `望遠鏡で見た${BODIES[kind].name} ${dateAt(place, date)}`;
    const size = sizeOf(kind, apparent(kind, date).far);
    this.note.textContent = `空での北が上、東が左です(望遠鏡では、逆さまや裏返しに見えることもあります)。${kind === 'moon' ? '' : `倍率を${number(Number((1864 / size).toPrecision(2)))}倍にすると、肉眼で見る月と同じ大きさになります。`}${kind === 'moon' || kind === 'mercury' || kind === 'mars' ? '' : kind === 'venus' ? '雲の模様は、目に見える光ではほとんど分かりません。' : '雲の模様は、地図を作ったときのもので、この日の姿とは違います。'}`;
    this.cycle(date);
    this.laps(date);
  }

  // ---- 大きな円盤 --------------------------------------------------------------
  private disc(date: number, rate: number): void {
    const { scene: { kind }, skin, wide, canvas, plot, frame } = this;
    const tall = round(min(wide * (wide < 480 ? 0.86 : 0.62), 380));
    const pose = poseOf(kind, date);
    const reach = skin?.ring?.outer ?? (kind === 'saturn' ? 2.34 : 1);
    const radius = min(0.4 * tall, (0.5 * wide - 40) / reach);
    const across = 2 * (radius * reach + 3);
    const sharp = rate > 1 ? 1 : min(2, window.devicePixelRatio || 1);
    const size = round(across * sharp);
    frame.style.cssText = `width: ${wide}px; height: ${tall}px`;
    canvas.style.cssText = `left: ${(wide - across) / 2}px; top: ${(tall - across) / 2}px; width: ${across}px; height: ${across}px`;
    if (canvas.width !== size) canvas.width = canvas.height = size;
    if (!skin) canvas.getContext('2d')!.clearRect(0, 0, size, size);
    else {
      this.held = rate > FAST && BODIES[kind].spin[1] && kind !== 'moon' && kind !== 'mercury' && kind !== 'venus' ? this.held ?? pose.lon : null;
      canvas.getContext('2d')!.putImageData(paint(size, radius * sharp, pose, skin, this.held === null ? 0 : this.held - pose.lon), 0, 0);
    }

    plot.setAttribute('viewBox', `${-wide / 2} ${-tall / 2} ${wide} ${tall}`);
    plot.setAttribute('aria-label', `地球から見た${BODIES[kind].name}。${round(100 * litOf(kind, date))}%が光っている`);
    plot.replaceChildren();
    const write = (words: string, x: number, y: number, name = '', anchor = 'middle') => { draw('text', { class: name, x: x.toFixed(1), y: y.toFixed(1), style: `text-anchor: ${anchor}` }, plot).textContent = words; };
    const long = outlineOf(pose);
    draw('ellipse', { class: 'rim', rx: radius.toFixed(1), ry: (radius * long).toFixed(1), transform: `rotate(${(-pose.tilt).toFixed(1)})` }, plot);
    // 自転の軸。北極は、こちら側に見えているときだけ、円盤の中から出る
    const pole = (sign: number) => {
      const way = [-sin(pose.tilt * RAD) * sign, -cos(pose.tilt * RAD) * sign];
      const from = radius * (pose.ahead.y * sign < 0 ? BODIES[kind].polar / BODIES[kind].equator * Math.sqrt(1 - pose.ahead.y ** 2) : long);
      const to = radius * long + 14;
      draw('path', { class: 'axis', d: `M${(way[0] * from).toFixed(1)} ${(way[1] * from).toFixed(1)}L${(way[0] * to).toFixed(1)} ${(way[1] * to).toFixed(1)}` }, plot);
      const spot = [way[0] * (to + 14), min(tall / 2 - 4, max(12 - tall / 2, way[1] * (to + 9) + 4))];
      write(sign > 0 ? '北極' : '南極', spot[0], spot[1], 'pole');
      return spot;
    };
    pole(-1);
    const [px, py] = pole(1);
    const ny = -tall / 2 + 46; // 空での向き。右の上に描くが、北極の名前があれば、左の上
    const nx = px > wide / 2 - 76 && py < ny + 16 ? -wide / 2 + 52 : wide / 2 - 16;
    draw('path', { class: 'scale', d: `M${nx - 26} ${ny}H${nx}V${ny - 26}M${nx - 22} ${ny - 4}l-4 4l4 4M${nx - 4} ${ny - 22}l4 -4l4 4` }, plot);
    write('北', nx, ny - 31, 'side');
    write('東', nx - 36, ny + 4, 'side');
    // 太陽のある側
    const lit = litOf(kind, date);
    if (lit < 0.997) {
      const angle = brightSide(kind, date) * RAD;
      const far = radius * (kind === 'saturn' ? 1.15 : 1) + 24;
      const [x, y] = [cos(angle), sin(angle)];
      draw('path', { class: 'sunward', d: 'M0 0H16M11 -4L16 0L11 4', transform: `translate(${(x * far).toFixed(1)} ${(y * far).toFixed(1)}) rotate(${(angle / RAD).toFixed(1)})` }, plot);
      if (abs(x) * (far + 22) + 50 < wide / 2) write('太陽の側', x * (far + 22), y * (far + 24) + 4, 'sun-name', abs(x) < 0.35 ? 'middle' : x > 0 ? 'start' : 'end');
      else write('太陽の側', Math.sign(x) * (wide / 2 - 28), y * (far + 8) + (y > 0 ? -14 : 24), 'sun-name'); // せまければ、矢印の上か下。図の真ん中に近いほう
    }
    // 物差し
    const per = sizeOf(kind, apparent(kind, date).far) / 2 / radius; // 1画素の秒角
    const unit = [600, 300, 60, 20, 10, 5, 2, 1, 0.5].find((n) => n / per < 0.34 * wide && n / per < 1.3 * radius) ?? 0.5;
    const [x, y] = [-wide / 2 + 10, tall / 2 - 10];
    draw('path', { class: 'scale', d: `M${x} ${y - 5}V${y}H${(x + unit / per).toFixed(1)}V${y - 5}` }, plot);
    write(unit >= 60 ? `${unit / 60}′(分角)` : `${unit}″(秒角)`, x, y - 9, 'side', 'start');
  }

  // ---- 小さな円盤の列 ------------------------------------------------------------
  private fill(n: number, made: string, title: string, dates: () => readonly (readonly [date: number, words: string])[], full = false): void {
    const strip = this.strips[n];
    const { kind, place, clock: { date } } = this.scene;
    const { skin, wide } = this;
    const key = `${kind} ${made} ${wide} ${!!skin} ${place.id}`;
    if (key !== strip.made) {
      strip.made = key;
      const all = dates();
      strip.head.textContent = title;
      const reach = kind === 'saturn' ? 2.34 : 1;
      const sizes = all.map(([at]) => sizeOf(kind, apparent(kind, at).far));
      // 全部が1列に入る、いちばん大きい縮尺
      const cell = wide < 480 ? 33 : 42;
      let [low, high] = [0, min(92 / max(...sizes), (wide < 480 ? 64 : 110) / max(...sizes) / reach)];
      const widths = (scale: number) => sizes.map((size) => max(cell, size * reach * scale + 6));
      const fits = (scale: number) => widths(scale).reduce((sum, one) => sum + one, 0) <= wide;
      if (fits(high)) low = high;
      for (let i = 0; i < 20; i++) {
        const mid = (low + high) / 2;
        if (fits(mid)) low = mid;
        else high = mid;
      }
      const deep = max(...sizes) * low + 6;
      strip.items = all.map(([at, words], i) => {
        const button = make('button');
        const sharp = min(2, window.devicePixelRatio || 1);
        const across = sizes[i] * reach * low + 4;
        const canvas = make('canvas');
        canvas.width = canvas.height = Math.ceil(across * sharp);
        canvas.style.width = canvas.style.height = `${across.toFixed(1)}px`;
        canvas.style.margin = `${((deep - across) / 2).toFixed(1)}px auto`;
        if (skin) canvas.getContext('2d')!.putImageData(paint(canvas.width, (sizes[i] * low * sharp) / 2, poseOf(kind, at), skin), 0, 0);
        button.style.width = `${widths(low)[i].toFixed(1)}px`;
        button.append(canvas, make('span', full ? dateAt(place, at).split('/')[0] : monthDay(place, at)), make('small', words || arcText(sizes[i])));
        button.setAttribute('aria-label', `${dateAt(place, at)} ${words} ${arcText(sizes[i])}`);
        button.title = `${dateAt(place, at)}へ`;
        button.addEventListener('click', () => this.scene.jump(at));
        return { date: at, button };
      });
      strip.row.replaceChildren(...strip.items.map(({ button }) => button));
      strip.row.style.setProperty('--deep', `${deep.toFixed(0)}px`);
    }
    const near = strip.items.reduce((best, one) => (abs(one.date - date) < abs(best.date - date) ? one : best), strip.items[0]);
    for (const item of strip.items) item.button.setAttribute('aria-current', String(item === near));
  }

  // 太陽との並び方がひとめぐりする間の変わり方
  private cycle(date: number): void {
    const { kind, place } = this.scene;
    const lap = lapOf(kind) * DAY;
    const narrow = this.wide < 480;
    const meets = meetingsOf(kind, 0, date - 1.25 * lap, date + 1.25 * lap).filter((at) => !isInner(kind) || apparent(kind, at).far > 1);
    const [from, to] = [meets.filter((at) => at <= date).at(-1) ?? date - lap, meets.find((at) => at > date) ?? date + lap];
    const title = `${kind === 'moon' ? '1か月の満ち欠け' : `${round((to - from) / DAY)}日でひとめぐりする、大きさと形の変わり方`}(${dateAt(place, from)}〜${dateAt(place, to)}。どれも同じ縮尺)`;
    this.fill(0, `${round(from / DAY)}`, title, () => {
      if (isInner(kind)) { // 太陽・惑星・地球のなす角が、決まった値になる日
        const near = meetingsOf(kind, 0, from + DAY, to - DAY).find((at) => apparent(kind, at).far < 1) ?? (from + to) / 2;
        const angle = (at: number) => acos(2 * litOf(kind, at) - 1) / RAD;
        const angles = narrow ? [40, 90, 130, 158] : [25, 60, 90, 118, 142, 162];
        return [...angles.map((one) => crossing((at) => angle(at) - one, from, near)), ...[...angles].reverse().map((one) => crossing((at) => angle(at) - one, near, to))].map((at) => [at, ''] as const);
      }
      const leads = kind === 'moon' ? (narrow ? [35, 90, 135, 180, -135, -90, -35] : [12, 35, 62, 90, 120, 150, 180, -150, -120, -90, -62, -35, -12])
        : narrow ? [-45, -90, -135, 180, 135, 90, 45] : [-22, -45, -90, -135, 180, 135, 90, 45, 22];
      const names: Record<number, string> = kind === 'moon' ? { 90: '上弦', 180: '満月', [-90]: '下弦' } : {};
      return leads.flatMap((lead) => meetingsOf(kind, lead, from, to).map((at) => [at, names[lead] ?? ''] as const)).sort(([a], [b]) => a - b);
    });
  }

  // 衝のたびの姿。月では、満月のたびの大きさ
  private laps(date: number): void {
    const { kind } = this.scene;
    const strip = this.strips[1];
    for (const part of [strip.head, strip.row]) part.classList.toggle('hidden', isInner(kind));
    if (isInner(kind)) return;
    const narrow = this.wide < 480;
    if (kind === 'moon') {
      const count = narrow ? 8 : 13;
      const base = strip.items.some(({ date: at }) => abs(at - date) < 8 * DAY) && strip.made.startsWith('moon') ? strip.made.split(' ')[1] : String(round(date / DAY));
      this.fill(1, base, '満月のたびの大きさ(近いときほど、大きく見える。どれも同じ縮尺)', () => {
        const from = Number(base) * DAY - (count / 2) * 29.53 * DAY;
        return meetingsOf('moon', 180, from, from + count * 29.53 * DAY).map((at) => [at, ''] as const);
      });
      return;
    }
    const step = LAPS[kind]! * lapOf(kind) * DAY;
    const count = narrow ? 7 : 11;
    const base = strip.items.some(({ date: at }) => abs(at - date) < step / 2) && strip.made.startsWith(kind) ? strip.made.split(' ')[1] : String(round(date / DAY));
    const title = { mars: '衝のたびの大きさ(大きく見えるときと、小さく見えるときがある。どれも同じ縮尺)', jupiter: '衝のたびの姿(どれも同じ縮尺)', saturn: '衝のたびの輪の傾き(約29年でひとめぐりする。正は、北の面が見える)', uranus: '衝のたびの向き(横倒しのまま約84年で1周するので、極と赤道が順に見える。数字は、真ん中の緯度)', neptune: '衝のたびの向き(数字は、真ん中の緯度)' }[kind as 'mars'];
    const words = (at: number) => (kind === 'mars' || kind === 'jupiter' ? '' : `${number(kind === 'saturn' ? openOf(at) : poseOf(kind, at).lat)}°`);
    this.fill(1, base, title, () => {
      const middle = Number(base) * DAY;
      return Array.from({ length: count }, (_, i) => middle + (i - (count - 1) / 2) * step).flatMap((guess) => {
        const near = meetingsOf(kind, 180, guess - 0.52 * lapOf(kind) * DAY, guess + 0.52 * lapOf(kind) * DAY);
        return near.length ? [near.reduce((a, b) => (abs(a - guess) < abs(b - guess) ? a : b))] : [];
      }).filter((at, i, all) => at > Date.UTC(1950, 0, 1) && at < Date.UTC(2051, 0, 1) && all.indexOf(at) === i).map((at) => [at, words(at)] as const);
    }, true);
  }
}
