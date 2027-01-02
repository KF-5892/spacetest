import * as THREE from 'three';
import { BODIES } from '../sky/bodies';
import { compass } from '../sky/geodesy';
import { BLACK, LEAST, ROWS, darkFor, instantOf, isUp, localOf, nightOf, noonOf, yearOfNights } from '../sky/nights';
import type { Night, Year } from '../sky/nights';
import { DAY, Ground, HOUR, SEEN, SUN_EDGE, apparent, lifted, litOf } from '../sky/seen';
import { COLORS, draw, make } from './figure';
import { RAD, brightSide, dateAt, litPath, shared, starSize, timeAt } from './skyparts';
import type { Box, Scene } from './skyparts';
import { number } from './words';

// ============================================================
// 「地球から見た惑星」の、見える時刻の図(FR-88)。1年の日付と1日の時刻の面に、その場所での高さを色で塗り、
// 選んだ日時の空全体を、天頂を真ん中にした丸い図で見せる
// ============================================================

const { PI, abs, ceil, cos, floor, max, min, round, sin } = Math;
const STEP = DAY / ROWS;
const PAD = { left: 38, right: 8, top: 6, bottom: 20 };
// 高さの色。1つの色相で、高いほど明るい
const RAMP = ['#123a55', '#1a5a80', '#2580ab', '#4aa8d2', '#86cdec', '#d3f0ff'];
const GROUNDS: readonly (readonly [sun: number, color: string, name: string])[] = [ // 太陽の高さごとの、空の色
  [SUN_EDGE, '#44506a', '昼'], [-6, '#323d59', '日の出前・日の入り後の明るい空'], [-12, '#1f2a47', ''], [BLACK, '#131c35', '薄明'], [-Infinity, '#070d1c', '夜'],
];
const rgb = (color: string): [number, number, number] => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) as [number, number, number];
const INKS = Array.from({ length: 91 }, (_, high) => {
  const at = (high / 90) * (RAMP.length - 1);
  const [a, b] = [rgb(RAMP[floor(at)]), rgb(RAMP[min(RAMP.length - 1, floor(at) + 1)])];
  return a.map((one, i) => round(one + (b[i] - one) * (at % 1)));
});
const SKIES = GROUNDS.map(([, color]) => rgb(color));
const skyOf = (sun: number): number => GROUNDS.findIndex(([low]) => sun > low);

export class NightView {
  readonly box = make('section', '', 'seen-night');
  private readonly head = make('h3');
  private readonly frame = make('div', '', 'seen-year');
  private readonly canvas = make('canvas');
  private readonly plot = draw('svg', { role: 'img', tabindex: 0 }, this.frame) as SVGSVGElement;
  private readonly legend = make('div', '', 'legend');
  private readonly keys = make('div', '', 'seen-keys');
  private readonly best = make('p', '', 'seen-fine');
  private readonly reading = make('p', '', 'chart-reading');
  private readonly domeHead = make('h3');
  private readonly dome = make('canvas', '', 'seen-dome');
  private year: Year | null = null;
  private made = '';
  private wide = 0;
  private tall = 0;
  private rows: [from: number, to: number] = [0, ROWS]; // 図に入れる時刻。正午から5分ごとに数える
  private cross: SVGElement | null = null;
  private told: number | null = null; // 指している所の日時
  private ground: Ground | null = null;
  private night: Night | null = null;

  constructor(private readonly scene: Scene) {
    this.frame.prepend(this.canvas);
    this.reading.setAttribute('aria-live', 'polite');
    this.dome.setAttribute('role', 'img');
    this.box.append(this.head, this.frame, this.legend, this.keys, this.reading, this.best, this.domeHead, this.dome);
    const point = (e: MouseEvent): number | null => {
      const { year, rows, wide, tall } = this;
      const { left, top, width } = this.plot.getBoundingClientRect();
      const k = wide / width;
      const [x, y] = [((e.clientX - left) * k - PAD.left) / (wide - PAD.left - PAD.right), ((e.clientY - top) * k - PAD.top) / (tall - PAD.top - PAD.bottom)];
      if (!year || x < -0.02 || x > 1.02 || y < -0.02 || y > 1.02) return null;
      const day = max(0, min(year.days - 1, floor(x * year.days)));
      return instantOf(this.scene.place.zone, year.first + day * DAY + round(rows[0] + max(0, min(1, y)) * (rows[1] - rows[0])) * STEP);
    };
    this.plot.addEventListener('click', (e) => {
      const date = point(e);
      if (date !== null) scene.jump(date);
    });
    this.plot.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') this.tell(point(e)); });
    this.plot.addEventListener('pointerleave', () => this.tell(null));
    this.plot.addEventListener('keydown', (e) => {
      const step = { ArrowRight: DAY, ArrowLeft: -DAY, ArrowDown: HOUR / 4, ArrowUp: -HOUR / 4 }[e.key];
      if (!step) return;
      e.preventDefault();
      scene.jump(scene.clock.date + step * (e.shiftKey ? 7 : 1));
    });
  }

  build(): void {
    this.made = '';
    this.place(true);
  }

  place(listing: boolean): void {
    const { kind, place, clock: { date } } = this.scene;
    const wide = this.box.clientWidth;
    if (!wide) return;
    const year = new Date(localOf(place.zone, noonOf(place.zone, date))).getUTCFullYear();
    const made = `${kind} ${place.id} ${year} ${wide}`;
    if (made !== this.made) {
      this.made = made;
      this.told = null;
      this.year = yearOfNights(kind, place, year);
      this.chart(wide, year);
    }
    if (this.told === null && (listing || this.scene.clock.rate > 1)) this.mark(date, listing);
  }

  private tell(date: number | null): void {
    if (date === this.told) return;
    this.told = date;
    this.mark(date ?? this.scene.clock.date, true);
  }

  // その夜の、全部の天体の見え方。側の表にも使う
  tonight(date: number): Night {
    const { place } = this.scene;
    const noon = noonOf(place.zone, date);
    if (this.night?.noon !== noon || this.night.place !== place) this.night = nightOf(place, date);
    return this.night;
  }

  // ---- 1年の図 ---------------------------------------------------------------
  private chart(wide: number, name: number): void {
    const { kind, place } = this.scene;
    const { days, sun, body } = this.year!;
    const tall = (this.tall = round(min(330, max(230, wide * 0.56))));
    this.wide = wide;
    const at = (day: number, row: number) => day * (ROWS + 1) + row;
    // 昼だけの時刻は省く
    let [from, to] = [ROWS, 0];
    for (let row = 0; row <= ROWS; row++) for (let day = 0; day < days; day += 3) if (sun[at(day, row)] < SUN_EDGE) [from, to] = [min(from, row), max(to, row)];
    if (from > to) [from, to] = [0, ROWS];
    this.rows = [max(0, floor(from / 12) * 12 - 12), min(ROWS, ceil(to / 12) * 12 + 12)];
    const [top, bottom] = this.rows;
    const { canvas, frame, plot } = this;
    const [room, deep] = [wide - PAD.left - PAD.right, tall - PAD.top - PAD.bottom];
    frame.style.cssText = `width: ${wide}px; height: ${tall}px`;
    canvas.style.cssText = `left: ${PAD.left}px; top: ${PAD.top}px; width: ${room}px; height: ${deep}px`;
    [canvas.width, canvas.height] = [days, bottom - top];
    const image = new ImageData(days, bottom - top);
    const dark = darkFor(kind);
    for (let row = top; row < bottom; row++) for (let day = 0; day < days; day++) {
      const [sky, high] = [sun[at(day, row)], lifted(body[at(day, row)])];
      const ink = sky < dark && high > 0 ? INKS[min(90, floor(high))] : SKIES[skyOf(sky)];
      image.data.set([...ink, 255], 4 * ((row - top) * days + day));
    }
    canvas.getContext('2d')!.putImageData(image, 0, 0);

    const { name: title } = BODIES[kind];
    this.head.textContent = `${title}が見える時刻 ${name}年、${place.name}`;
    plot.setAttribute('viewBox', `0 0 ${wide} ${tall}`);
    plot.setAttribute('aria-label', `${name}年の日付と時刻ごとの、${place.name}での${title}の高さ。左右の矢印のキーで日付を、上下で時刻を選べます`);
    plot.replaceChildren();
    const x = (day: number) => PAD.left + (room * day) / days;
    const y = (row: number) => PAD.top + (deep * (row - top)) / (bottom - top);
    const write = (words: string, left: number, down: number, name = '', anchor = 'middle') => { draw('text', { class: name, x: left.toFixed(1), y: down.toFixed(1), style: `text-anchor: ${anchor}` }, plot).textContent = words; };
    for (let row = ceil(top / 24) * 24; row <= bottom; row += 24) {
      const hour = (12 + row / 12) % 24;
      draw('path', { class: 'grid', d: `M${PAD.left} ${y(row).toFixed(1)}h${room}` }, plot);
      if (hour % (deep / ((bottom - top) / 24) < 15 ? 4 : 2) === 0) write(`${hour}時`, PAD.left - 5, max(PAD.top + 9, min(tall - PAD.bottom, y(row) + 4)), '', 'end');
    }
    for (let month = 0; month < 12; month++) {
      const day = (Date.UTC(name, month, 1) - Date.UTC(name, 0, 1)) / DAY;
      if (month) draw('path', { class: 'grid', d: `M${x(day).toFixed(1)} ${PAD.top}v${deep}` }, plot);
      write(wide < 480 ? String(month + 1) : `${month + 1}月`, x(day + 15), tall - 6);
    }
    // 空の明るさの変わり目と、出・南中・入の線
    const line = (name: string, find: (day: number) => number | null, words = '') => {
      const spots: [x: number, y: number][] = [];
      let d = '';
      let last: number | null = null;
      for (let day = 0; day < days; day++) {
        const row = find(day);
        if (row === null || row < top || row > bottom) { last = null; continue; }
        d += `${last !== null && abs(row - last) < 24 ? 'L' : 'M'}${x(day + 0.5).toFixed(1)} ${y(row).toFixed(1)}`;
        spots.push([x(day + 0.5), y(row)]);
        last = row;
      }
      if (!d) return;
      if (name !== 'dusk' && name !== 'deep') draw('path', { class: `${name} back`, d }, plot);
      draw('path', { class: name, d }, plot);
      const inside = spots.filter(([left, down]) => left > PAD.left + 24 && left < wide - 30 && down > PAD.top + 16 && down < tall - PAD.bottom - 8);
      if (words && inside.length > 12) {
        const [left, down] = inside[floor(inside.length * (name === 'transit' ? 0.5 : 0.62))];
        write(words, left, down - 5, 'line-name');
      }
    };
    const meet = (values: Float32Array, level: number, up: boolean) => (day: number) => { // 高さが level を横切る時
      for (let row = top + 1; row <= bottom; row++) {
        const [a, b] = [values[at(day, row - 1)], values[at(day, row)]];
        if (up ? a <= level && b > level : a > level && b <= level) return row - 1 + (level - a) / (b - a);
      }
      return null;
    };
    for (const up of [false, true]) {
      line('dusk', meet(sun, SUN_EDGE, up));
      line('deep', meet(sun, BLACK, up));
    }
    if (kind !== 'moon') {
      line('rise', meet(body, -34 / 60, true), '出');
      line('set', meet(body, -34 / 60, false), '入');
      line('transit', (day) => {
        let most = top;
        for (let row = top; row <= bottom; row++) if (body[at(day, row)] > body[at(day, most)]) most = row;
        return most === top || most === bottom || !isUp(body[at(day, most)]) ? null : most;
      }, '南中');
    }
    this.cross = draw('g', { class: 'cross' }, plot);
    this.explain();
  }

  private explain(): void {
    const { kind, place } = this.scene;
    const bar = make('i');
    bar.style.background = `linear-gradient(90deg, ${RAMP.join(', ')})`;
    this.legend.replaceChildren(bar, ...[0, 30, 60, 90].map((high) => {
      const label = make('span', high ? `${high}°` : '高さ 0°');
      label.style.left = `${(100 * high) / 90}%`;
      return label;
    }));
    const key = (style: string, name: string, words: string) => {
      const node = make('span', words);
      const mark = make('i', '', name);
      mark.style.background = style;
      node.prepend(mark);
      return node;
    };
    this.keys.replaceChildren(
      key(GROUNDS[0][1], 'patch', '昼'), key(GROUNDS[2][1], 'patch', '薄明'), key(GROUNDS[4][1], 'patch', '夜(地平線の下)'), key('', 'dusk', '日の入りと日の出'), key('', 'deep', '空が真っ暗になる境'),
    );
    // 見える時間の長い時期
    const { days, sun, body, first } = this.year!;
    const dark = darkFor(kind);
    const long = Array.from({ length: days }, (_, day) => {
      let count = 0;
      for (let row = 0; row < ROWS; row++) if (sun[day * (ROWS + 1) + row] < dark && lifted(body[day * (ROWS + 1) + row]) > LEAST) count++;
      return count / 12; // 時間
    });
    const write = (day: number) => { const date = new Date(first + day * DAY); return `${date.getUTCMonth() + 1}月${date.getUTCDate()}日`; };
    const most = long.indexOf(max(...long));
    const spans: [from: number, to: number][] = [];
    long.forEach((hours, day) => {
      if (hours < 1) return;
      if (spans.length && day - spans.at(-1)![1] <= 3) spans.at(-1)![1] = day;
      else spans.push([day, day]);
    });
    const shown = spans.filter(([a, b]) => b - a >= 4);
    const rule = `(地平線から${LEAST}°より高く、${dark === BLACK ? '空が真っ暗な' : '太陽が地平線の下6°より低い'}とき)`;
    this.best.textContent = kind === 'moon' ? '縞は、月が毎日およそ50分ずつ遅く昇ることを表します。満月のころは一晩中、新月のころは見えません。'
      : !long[most] ? `この年、${place.name}では、夜に見える日がありません${rule}。`
      : !shown.length ? `夜に見える時間は短く、いちばん長い${write(most)}ごろでも、約${number(60 * long[most])}分です${rule}。`
        : `夜に1時間より長く見えるのは、${shown.map(([a, b]) => (b - a >= days - 1 ? '1年じゅう' : `${write(a)}〜${write(b)}`)).join('と、')}。いちばん長いのは${write(most)}ごろで、${number(long[most], 1)}時間です${rule}。`;
  }

  // ---- 選んだ日時 --------------------------------------------------------------
  private mark(date: number, telling: boolean): void {
    const { kind, place } = this.scene;
    const { year, cross, rows: [top, bottom], wide, tall } = this;
    if (!year || !cross) return;
    const noon = noonOf(place.zone, date);
    const local = localOf(place.zone, date);
    const day = floor((local - year.first) / DAY);
    const row = (local - year.first - day * DAY) / STEP;
    const [x, y] = [PAD.left + ((wide - PAD.left - PAD.right) * (day + 0.5)) / year.days, PAD.top + ((tall - PAD.top - PAD.bottom) * (row - top)) / (bottom - top)];
    cross.replaceChildren();
    const inside = y >= PAD.top && y <= tall - PAD.bottom;
    draw('path', { d: `M${x.toFixed(1)} ${PAD.top}V${tall - PAD.bottom}${inside ? `M${PAD.left} ${y.toFixed(1)}H${wide - PAD.right}` : ''}` }, cross);
    if (inside) draw('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: 5.5 }, cross);
    if (this.ground?.place !== place || abs(noon - this.stamp) > DAY) {
      this.ground = new Ground(place, noon);
      this.stamp = noon;
    }
    this.heavens(date);
    if (!telling) return;
    const ground = this.ground!;
    const { high, turn } = ground.see(kind, date);
    const sun = ground.see('sun', date).high;
    const sky = sun > SUN_EDGE ? `昼(太陽の高さ ${number(lifted(sun))}°)` : sun > -6 ? '日の出前・日の入り後の、明るい空' : sun > BLACK ? '薄明(空に明るさが残る)' : '空は真っ暗';
    const where = high < -34 / 60 ? '地平線の下' : `高さ ${number(lifted(high))}°、方位 ${compass(turn)}(${number(turn)}°)`;
    this.reading.replaceChildren(make('b', `${dateAt(place, date)} ${timeAt(place, date)}`), ` ${BODIES[kind].name}は、${where}。${sky}`);
    this.domeHead.textContent = `${dateAt(place, date)} ${timeAt(place, date)} の、${place.name}の空`;
    this.dome.setAttribute('aria-label', `${this.domeHead.textContent}の全体。${SEEN.filter((one) => isUp(ground.see(one, date).high)).map((one) => BODIES[one].name).join('、') || '惑星と月は、どれも地平線の下'}が見える高さにある`);
  }
  private stamp = 0;

  // 空の全体。真ん中が天頂、まわりが地平線。寝転んで見上げた向きなので、北を上にすると東は左
  private heavens(date: number): void {
    const { scene: { kind, sky }, dome, ground } = this;
    const width = min(this.wide, 380);
    const sharp = min(2, window.devicePixelRatio || 1);
    dome.style.width = dome.style.height = `${width}px`;
    const size = round(width * sharp);
    if (dome.width !== size) dome.width = dome.height = size;
    const c = dome.getContext('2d')!;
    c.setTransform(sharp, 0, 0, sharp, (width / 2) * sharp, (width / 2) * sharp);
    c.clearRect(-width / 2, -width / 2, width, width);
    const r = width / 2 - 18;
    const sun = ground!.see('sun', date).high;
    c.beginPath();
    c.arc(0, 0, r, 0, 2 * PI);
    c.fillStyle = GROUNDS[skyOf(sun)][1];
    c.fill();
    c.save();
    c.clip();
    c.lineWidth = 0.8;
    c.strokeStyle = 'rgba(207, 226, 255, 0.16)';
    for (const high of [30, 60]) {
      c.beginPath();
      c.arc(0, 0, (r * (90 - high)) / 90, 0, 2 * PI);
      c.stroke();
    }
    c.beginPath();
    for (const turn of [0, 90]) {
      c.moveTo(-r * sin(turn * RAD), -r * cos(turn * RAD));
      c.lineTo(r * sin(turn * RAD), r * cos(turn * RAD));
    }
    c.stroke();
    const { zenith, north } = ground!.axes(date);
    const east = new THREE.Vector3().crossVectors(north, zenith);
    const spot = (high: number, turn: number): [x: number, y: number] => [(-r * (90 - high) * sin(turn * RAD)) / 90, (-r * (90 - high) * cos(turn * RAD)) / 90];
    const at = (way: THREE.Vector3): [x: number, y: number, high: number] => {
      const high = Math.asin(max(-1, min(1, way.dot(zenith)))) / RAD;
      return [...spot(high, Math.atan2(way.dot(east), way.dot(north)) / RAD), high];
    };
    if (sky && sun < -3) { // 明るい空では、星は見えない
      const limit = sun < BLACK ? 4.6 : sun < -12 ? 3.6 : sun < -6 ? 2.2 : 0.6;
      c.strokeStyle = 'rgba(127, 170, 230, 0.3)';
      c.beginPath();
      if (sun < -6) for (const { chains } of sky.constellations) for (const chain of chains) {
        let last = false;
        for (const { way } of chain) {
          const [x, y, high] = at(way);
          if (high < -12) { last = false; continue; }
          if (last) c.lineTo(x, y);
          else c.moveTo(x, y);
          last = true;
        }
      }
      c.stroke();
      c.fillStyle = 'rgba(232, 240, 255, 0.85)';
      c.beginPath();
      for (const { way, magnitude } of sky.stars) {
        if (magnitude > limit || way.dot(zenith) < 0) continue;
        const [x, y] = at(way);
        const size = 0.8 * starSize(magnitude);
        c.moveTo(x + size, y);
        c.arc(x, y, size, 0, 2 * PI);
      }
      c.fill();
    }
    // 選んだ天体の、この日の通り道。1時間ごとに点を打つ
    const noon = noonOf(this.scene.place.zone, date);
    const { way, far } = apparent(kind, date);
    c.strokeStyle = 'rgba(255, 210, 127, 0.6)';
    c.beginPath();
    let last = false;
    const dots: [number, number][] = [];
    for (let n = 0; n <= 96; n++) {
      const when = noon + (n * DAY) / 96;
      const { high, turn } = kind === 'moon' ? ground!.see(kind, when) : ground!.look(way, far, when);
      if (!isUp(high)) { last = false; continue; }
      const [x, y] = spot(lifted(high), turn);
      if (last) c.lineTo(x, y);
      else c.moveTo(x, y);
      last = true;
      if (n % 4 === 0) dots.push([x, y]);
    }
    c.stroke();
    c.fillStyle = 'rgba(255, 210, 127, 0.8)';
    c.beginPath();
    for (const [x, y] of dots) {
      c.moveTo(x + 1.8, y);
      c.arc(x, y, 1.8, 0, 2 * PI);
    }
    c.fill();
    c.restore();
    c.strokeStyle = 'rgba(207, 226, 255, 0.5)';
    c.lineWidth = 1;
    c.beginPath();
    c.arc(0, 0, r, 0, 2 * PI);
    c.stroke();

    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    c.textAlign = 'center';
    c.font = '700 12px sans-serif';
    c.fillStyle = '#cfe2ff';
    for (const [words, turn] of [['北', 0], ['東', 90], ['南', 180], ['西', 270]] as const) c.fillText(words, -(r + 10) * sin(turn * RAD), -(r + 10) * cos(turn * RAD));
    c.font = '12px sans-serif';
    c.textAlign = 'left';
    const names: { words: string; x: number; y: number; size: number; chosen: boolean }[] = [];
    for (const one of ['sun', ...SEEN.filter((other) => other !== kind), kind] as const) {
      const { high, turn } = ground!.see(one, date);
      if (!isUp(high)) continue;
      const [x, y] = spot(lifted(high), turn);
      const size = one === 'sun' ? 8 : one === 'moon' ? 7 : one === 'uranus' || one === 'neptune' ? 2.5 : 4;
      if (one === 'moon') {
        // 欠けた側の向きは、天の北ではなく、天頂を上にして直す
        const [sx, sy] = at(apparent('sun', date).way);
        c.save();
        c.translate(x, y);
        c.rotate(Math.hypot(sx - x, sy - y) > 2 * r ? brightSide('moon', date) * RAD : Math.atan2(sy - y, sx - x));
        c.fillStyle = '#3a4563';
        c.beginPath();
        c.arc(0, 0, size, 0, 2 * PI);
        c.fill();
        c.fillStyle = '#f1f3f7';
        c.fill(new Path2D(litPath(litOf('moon', date), size)));
        c.restore();
      } else {
        c.fillStyle = one === 'sun' ? '#ffd76a' : COLORS[one];
        c.beginPath();
        c.arc(x, y, size, 0, 2 * PI);
        c.fill();
      }
      if (one === kind) {
        c.strokeStyle = '#ffd27f';
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(x, y, size + 5, 0, 2 * PI);
        c.stroke();
      }
      names.unshift({ words: one === 'sun' ? '太陽' : BODIES[one].name, x, y, size: one === kind ? size + 5 : size, chosen: one === kind });
    }
    // 名前は、ほかの丸や名前に重ならない所へ、選んだ天体から順に書く。丸の右・左・少し下・少し上
    const taken: Box[] = names.map(({ x, y, size }) => [x - size - 1, y - size - 1, x + size + 1, y + size + 1]);
    c.lineWidth = 3;
    c.strokeStyle = '#040914';
    for (const { words, x, y, size, chosen } of names) {
      const long = 12 * words.length;
      const places = [0, 12, -12, 24, -24].flatMap((down): Box[] => [x + size + 5, x - size - 5 - long].map((left) => [left, y + down - 6, left + long, y + down + 6]));
      const free = places.filter(([left, , right]) => left > -r && right < r);
      const box = free.find((one) => !taken.some((other) => shared(one, other) > 0)) ?? free[0] ?? places[0];
      taken.push(box);
      c.fillStyle = chosen ? '#ffe3ae' : '#e6eeff';
      c.strokeText(words, box[0], box[1] + 6);
      c.fillText(words, box[0], box[1] + 6);
    }
  }
}
