import { distanceText } from '../sky/almanac';
import type { Clock } from '../sky/almanac';
import { AU_KM, BODIES, PLANETS } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import { climeOf } from '../sky/climes';
import { seasonTitle } from '../sky/daylight';
import { FIRST_DATE, LAST_DATE } from '../sky/orbits';
import { SEASONS, SUN_COLORS, Slow, TURNS, dailySun, dayOf, edgeOf, halfDay, leanOf, lightAt, nearTime, peakOf, seasonOf, shadeOf, slow, slowSun, sunAt, sunColor, uprightOf, yearAt, yearMs } from '../sky/seasons';
import type { Sun, Year } from '../sky/seasons';
import { ORDER, eventsCsv, grainOf, gridCsv, seasonsCsv, summaryOf, tiltOf } from '../sky/seasontables';
import type { Spot } from '../world/charted';
import { cycleText, lengthText, lsText, slashed, ticksOf, tiltText, whenText } from './daywords';
import { Labels, draw, linked, make, wideOf } from './figure';
import { saveCsv } from './save';
import { number, three } from './words';

// ============================================================
// 太陽系の地図の「季節」(FR-83)。選んだ天体が太陽のまわりを1周する間の季節、緯度ごとの日の当たり方、選んだ緯度の移り変わりと、
// 惑星の季節の長さくらべを出す。計算は sky/seasons.ts。初めて開くときに読み込む(chart.ts)。
// 水星は、季節がなく、公転の2回分で1日が過ぎるので、場所ごとの日の当たり方と、選んだ場所の1日を出す。
// 緯度は、その天体の地図と同じ測り方で書き、計算するときに、地面の向きの緯度へ直す(uprightOf)
// ============================================================

const COLS = 361; // 1年を分ける数
const ROWS = 181; // 緯度を分ける数
const PAD = { left: 38, right: 42, top: 6, bottom: 32 }; // 色の図の、まわりの余白(px)
const TREND = { top: 18, bottom: 18 }; // 折れ線の、上と下の余白(px)
const STRIP = { off: 13, wide: 14 }; // 1年の平均の帯の、図からの離れと幅(px)
const BALL = 12;  // 軌道の図の、天体の半径(px)
const FLAT = 8;   // 軸の傾きがこれより小さければ、白夜と極夜の名前は書かない(度)
const DAY = 86400000;
const GRAINS = ['day', 'month', 'year'] as const; // 日付の書き方。細かい順
const LAPS = ['#ffce71', '#8fb2ff']; // 水星の、1周目と2周目

const { PI, cos, sin, round } = Math;
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const latText = (lat: number): string => (lat ? `${lat > 0 ? '北緯' : '南緯'}${number(Math.abs(lat))}°` : '赤道');
const lonText = (lon: number): string => (lon % 180 ? `${lon > 0 ? '東経' : '西経'}${number(Math.abs(lon))}°` : `経度${Math.abs(lon)}°`);
// 明るい地の上では、暗い字にする
const inkOn = (color: string): string => ([1, 3, 5].reduce((sum, at, i) => sum + [0.3, 0.59, 0.11][i] * parseInt(color.slice(at, at + 2), 16), 0) > 120 ? '#04121a' : '#f2fbff');

// 図で読む所。ないものは、選んである値
interface Point {
  lat?: number;
  lon?: number;
  date?: number;
}

export class SeasonChart {
  private readonly all = document.getElementById('season-all')!;
  private readonly go = document.getElementById('season-go') as HTMLButtonElement;
  private readonly orbit = document.getElementById('season-orbit') as unknown as SVGSVGElement;
  private readonly list = document.getElementById('season-list')!;
  private readonly frame = document.getElementById('season-map')!;
  private readonly canvas = this.frame.querySelector('canvas')!;
  private readonly plot = this.frame.querySelector('svg')!;
  private readonly legend = document.getElementById('season-legend')!;
  private readonly reading = document.getElementById('season-reading')!;
  private readonly trend = document.getElementById('season-trend') as unknown as SVGSVGElement;
  private readonly bars = document.getElementById('season-bars') as unknown as SVGSVGElement;
  private readonly table = document.getElementById('season-table')!;
  private readonly marks = [...document.querySelectorAll<HTMLButtonElement>('#season-marks button')];
  private readonly today = document.getElementById('season-today')!;
  private readonly faces = new Map<BodyKind, HTMLButtonElement>();
  private readonly names = new Labels<string>();
  private readonly inks = new Uint8ClampedArray(3 * 256); // 日光の色を、先に求めておく
  private readonly now = make('b'); // 凡例の中の、読んでいる値の印
  private kind: BodyKind = 'mars';
  private here: BodyKind | null = null;
  private mark: 'sun' | 'day' = 'sun';
  private year: Year = { turns: [0, 0, 0, 0, 0], near: null, far: null };
  private suns: readonly Sun[] = []; // 折れ線の横の幅を等しく分けた日時の、太陽の位置。ふつうは1年、水星では1日(公転の2回分)
  private values = new Float32Array(0); // 色の図の値。北極から、左の端から
  private cells: [wide: number, tall: number] = [COLS, ROWS];
  private most = 1; // 色の右の端の値
  private lat = 45;
  private lon = 0;      // 水星で選んだ経度
  private held = false; // 場所を選んだか
  private width = 320;  // 図の幅と、色の図の高さ(px)
  private height = 260;
  private spot: (sun: Sun) => [x: number, y: number, way: number] = () => [0, 0, 0]; // 軌道の図の中の位置と、太陽から見た向き(ラジアン)
  private place: SVGElement | null = null; // 軌道の図の、選んである日時の印
  private cross: SVGElement | null = null; // 色の図の、選んだ所
  private stroke: SVGElement | null = null; // 折れ線の、選んだ日時

  constructor(private readonly clock: Clock, private readonly onPick: (kind: BodyKind) => void, onGo: (kind: BodyKind, spot: Spot | null) => void) {
    for (let i = 0; i < 256; i++) this.inks.set(sunColor(i / 255), 3 * i);
    for (const kind of ORDER) {
      const button = make('button');
      const tilt = tiltOf(kind);
      button.append(glyph(tilt), make('span', BODIES[kind].name), make('small', `${number(tilt)}°`));
      button.setAttribute('aria-label', `${BODIES[kind].name}。軸の傾き${tiltText(tilt)}`);
      button.addEventListener('click', () => onPick(kind));
      this.faces.set(kind, button);
    }
    this.all.replaceChildren(...this.faces.values());
    for (const button of this.marks) button.addEventListener('click', () => { this.mark = button.dataset.mark as 'sun' | 'day'; this.chart(); });
    // 選んだ緯度では、昼の側の、太陽が真上に来る所から少し離れた所を見下ろす
    this.go.addEventListener('click', () => onGo(this.kind, this.held ? { lat: this.lat, lon: slow(this.kind) ? this.lon : ((sunAt(this.kind, clock.date).lon + 560) % 360) - 180 } : null));
    this.today.addEventListener('click', () => { clock.set(Date.now()); this.refresh(); });

    const press = (id: string, run: () => void) => document.getElementById(id)!.addEventListener('click', run);
    press('season-csv', () => saveCsv(`cosmoliner-seasons-${this.kind}.csv`, eventsCsv(this.kind)));
    press('season-map-csv', () => saveCsv(`cosmoliner-sunlight-${this.kind}.csv`, gridCsv(this.kind, this.clock.date)));
    press('season-all-csv', () => saveCsv('cosmoliner-seasons.csv', seasonsCsv()));

    // 色の図と、その下の折れ線。マウスでは、押した所だけを覚える
    const follow = (area: SVGSVGElement, at: (across: number, y: number) => Point | null) => {
      const take = (e: PointerEvent) => {
        const { left, top } = area.getBoundingClientRect();
        const point = at((e.clientX - left - PAD.left) / this.room, e.clientY - top);
        if (!point) return;
        if (e.type === 'pointerdown' || e.pointerType !== 'mouse') this.hold(point);
        else this.read(point);
      };
      area.addEventListener('pointerdown', take);
      area.addEventListener('pointermove', take);
      area.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.read({}); });
    };
    follow(this.plot, (across, y) => {
      const lat = 90 - (180 * (y - PAD.top)) / (this.height - PAD.top - PAD.bottom);
      if (Math.abs(lat) > 95 || across < -0.05 || across > 1.05) return null;
      const side = clamp(across, 0, 1);
      return { lat: clamp(round(lat), -90, 90), ...(slow(this.kind) ? { lon: round(360 * side - 180) } : { date: this.dateAt(side) }) };
    });
    follow(this.trend, (across) => ({ date: this.dateAt(clamp(across, 0, 1)) }));
    for (const area of [this.plot, this.trend]) area.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key];
      if (!step) return;
      e.preventDefault();
      const east = slow(this.kind) && area === this.plot;
      this.hold({
        lat: clamp(this.lat + step[1], -90, 90),
        ...(east ? { lon: ((this.lon + 5 * step[0] + 540) % 360) - 180 } : { date: this.dateAt(clamp(this.across(this.clock.date) + step[0] / 120, 0, 1)) }),
      });
    });
    this.table.closest('details')!.addEventListener('toggle', () => this.tabulate());
  }

  // kind の季節を出す。here は、いまいる天体
  show(kind: BodyKind, here: BodyKind | null): void {
    if (kind !== this.kind || !this.suns.length) {
      [this.lat, this.lon, this.held] = [slow(kind) ? 0 : 45, 0, false];
      this.suns = [];
    }
    [this.kind, this.here] = [kind, here];
    for (const [other, button] of this.faces) button.setAttribute('aria-pressed', String(other === kind));
    const face = this.faces.get(kind)!;
    if (this.all.scrollWidth > this.all.clientWidth) this.all.scrollLeft = face.offsetLeft - (this.all.clientWidth - face.offsetWidth) / 2;
    this.frame.closest('.chart-season')!.classList.toggle('slow', slow(kind));
    const { text, sources } = climeOf(kind);
    document.getElementById('season-head')!.textContent = seasonTitle(kind);
    document.getElementById('season-story')!.textContent = text;
    document.getElementById('season-sources')!.replaceChildren('出典: ', ...linked(sources));
    this.refresh();
    this.tabulate();
  }

  // いまの天体と日時の年で、全部の図を作り直す
  private refresh(): void {
    this.width = Math.max(240, this.frame.parentElement!.clientWidth);
    this.height = round(clamp(0.34 * this.width, 200, Math.max(200, Math.min(330, innerHeight - 190))));
    this.follow();
    this.revolve();
    this.chart();
    this.compare();
  }

  private get room(): number {
    return this.width - PAD.left - PAD.right;
  }

  // 横の位置(左の端が0、右の端が1)と日時
  private dateAt(across: number): number {
    const [first, last] = [this.suns[0].date, this.suns[this.suns.length - 1].date];
    return first + Math.min(across, 0.99999) * (last - first);
  }
  private across(date: number): number {
    const [first, last] = [this.suns[0].date, this.suns[this.suns.length - 1].date];
    return (date - first) / (last - first);
  }

  // 日時を含む1年の、太陽の位置を調べる
  private follow(): void {
    const { kind, clock: { date } } = this;
    if (this.suns.length && this.across(date) >= 0 && this.across(date) < 1) return;
    this.year = yearAt(kind, date);
    let [first, last] = [this.year.turns[0], this.year.turns[4]];
    if (slow(kind)) { // 経度0度が正午になる近日点から、次に同じになるまで
      const noon = (at: number) => Math.abs(sunAt(kind, at).lon) < 90;
      first = nearTime(kind, date - 2.2 * yearMs(kind));
      while (!noon(first) || first + 2 * yearMs(kind) <= date) first = nearTime(kind, first + DAY);
      last = first + dayOf(kind) * 3600000;
    }
    this.suns = Array.from({ length: COLS }, (_, i) => sunAt(kind, first + ((last - first) * i) / (COLS - 1)));
  }

  private hold(point: Point): void {
    const { lat = this.lat, lon = this.lon, date } = point;
    [this.lat, this.lon, this.held] = [lat, lon, true];
    const known = date === undefined || (date >= FIRST_DATE && date <= LAST_DATE);
    if (date !== undefined && known) this.clock.set(date);
    this.label();
    this.stand();
    this.draft();
    this.read(known ? {} : point);
  }

  private label(): void {
    const { kind, here, held, lat, lon } = this;
    const { name } = BODIES[kind];
    this.go.textContent = held ? `${name}の、${latText(lat)}${slow(kind) ? `・${lonText(lon)}` : ''}を見下ろす` : kind === here ? `いまいる${name}で、日当たりを見る` : `${name}へ行って、日当たりを見る`;
  }

  // ---- 太陽のまわりの1周 -----------------------------------------------------
  private revolve(): void {
    const { kind, orbit, year: { turns, near, far }, names } = this;
    const room = Math.max(240, orbit.parentElement!.clientWidth);
    const size = clamp(Math.min(room, innerHeight - 170), 240, 380);
    const half = [Math.min(room, size + 150) / 2, size / 2];
    orbit.setAttribute('viewBox', `${-half[0]} ${-half[1]} ${2 * half[0]} ${2 * half[1]}`);
    orbit.style.cssText = `width: ${2 * half[0]}px; height: ${2 * half[1]}px`;
    orbit.setAttribute('aria-label', `${BODIES[kind].name}が太陽のまわりを1周する間の季節`);
    orbit.replaceChildren();
    names.clear();
    const still = slow(kind);
    const wheel = still ? this.suns.slice(0, (COLS + 1) / 2) : this.suns; // 太陽のまわりの1周
    const turned = still ? wheel[0].turn : 0; // 水星では、近日点を右に置く
    const place = ({ turn, au }: Sun, way = ((turn - turned) * PI) / 180): [number, number, number] => [au * cos(way), -au * sin(way), way];
    const round1 = wheel.map((sun) => place(sun));
    const [left, right, top, bottom] = [0, 1].flatMap((i) => [Math.min(...round1.map((at) => at[i])), Math.max(...round1.map((at) => at[i]))]);
    const arm = still ? 1.7 * BALL + 4 : BALL + 3; // 天体の絵の半径
    const reach = Math.min((2 * (half[0] - arm - 4)) / (right - left), (2 * (half[1] - arm - 18)) / (bottom - top));
    this.spot = (sun) => {
      const [x, y, way] = place(sun);
      return [reach * (x - (left + right) / 2), reach * (y - (top + bottom) / 2), way];
    };
    const { spot } = this;
    const [sx, sy] = [(-reach * (left + right)) / 2, (-reach * (top + bottom)) / 2]; // 太陽
    const line = (suns: readonly Sun[]) => suns.map((sun) => spot(sun).slice(0, 2).map((v) => v.toFixed(1)).join(' ')).join('L');
    const mark = (key: string, words: string, sun: Sun, r: number): SVGElement => {
      const [x, y] = spot(sun);
      const group = draw('g', { transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` }, orbit);
      names.add(key, words, r, group);
      names.move(key, x, y);
      return group;
    };
    if (still) draw('path', { class: 'path', d: `M${line(wheel)}Z` }, orbit);
    else SEASONS.forEach(([name, color], i) => { // 扇形の面積は、季節の長さに比例する
      const suns = Array.from({ length: 41 }, (_, n) => sunAt(kind, turns[i] + ((turns[i + 1] - turns[i]) * n) / 40));
      draw('path', { d: `M${sx} ${sy}L${line(suns)}Z`, fill: color, 'fill-opacity': 0.26 }, orbit);
      draw('path', { d: `M${line(suns)}`, class: 'arc', stroke: color }, orbit);
      const [x, y] = spot(suns[20]).map((v, n) => (v + 0.75 * [sx, sy, 0][n]) / 1.75);
      const text = draw('text', { class: 'season', x: x.toFixed(1), y: y.toFixed(1) }, orbit);
      text.textContent = name;
      draw('tspan', { x: x.toFixed(1), dy: 15 }, text).textContent = cycleText((turns[i + 1] - turns[i]) / DAY);
    });
    draw('circle', { class: 'sun', cx: sx, cy: sy, r: 7 }, orbit);
    draw('text', { class: 'sun-name', x: sx, y: sy + 21 }, orbit).textContent = '太陽';
    for (const [at, key, words] of [[near, 'near', '近日点'], [far, 'far', '遠日点']] as const) {
      if (at === null || still) continue;
      const sun = sunAt(kind, at);
      const [x, y, way] = spot(sun);
      draw('path', { class: 'tick', d: `M${x - 6 * cos(way)} ${y + 6 * sin(way)}L${x + 6 * cos(way)} ${y - 6 * sin(way)}` }, orbit);
      mark(key, words, sun, 6);
    }
    const lean = (leanOf(kind, turns[0]) * PI) / 180;
    const quarter = (COLS - 1) / 4;
    (still ? ['近日点', '', '遠日点', ''] : TURNS).forEach((name, i) => {
      const sun = still ? this.suns[round((quarter / 2) * i)] : sunAt(kind, turns[i] + 1);
      const group = mark(`turn${i}`, name, sun, arm);
      const way = spot(sun)[2];
      draw('circle', { class: 'ball', r: BALL }, group);
      const [x, y] = [BALL * sin(way), BALL * cos(way)];
      draw('path', { class: 'night', d: `M${(-x).toFixed(2)} ${(-y).toFixed(2)}A${BALL} ${BALL} 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)}Z` }, group);
      if (still) LAPS.forEach((color, lap) => { // 経度0度の向き。1周目と2周目では、反対になる
        const to = way + PI - (this.suns[round((quarter / 2) * i) + 2 * quarter * lap].lon * PI) / 180;
        draw('path', { class: 'arrow', stroke: color, d: `M0 0L${(1.7 * BALL * cos(to)).toFixed(1)} ${(-1.7 * BALL * sin(to)).toFixed(1)}` }, group);
        draw('circle', { cx: (1.7 * BALL * cos(to)).toFixed(1), cy: (-1.7 * BALL * sin(to)).toFixed(1), r: 2.6, fill: color }, group);
      });
      else { // 北から見た、赤道と、北極を通る軸。軸は、いつも同じ向きを指す
        draw('path', { class: 'belt', d: `M${-BALL} 0A${BALL} ${(BALL * cos(lean)).toFixed(2)} 0 0 1 ${BALL} 0` }, group);
        draw('path', { class: 'axis', d: `M0 ${(BALL * sin(lean)).toFixed(1)}V${(1.7 * BALL * sin(lean)).toFixed(1)}` }, group);
        draw('circle', { class: 'north', cy: (BALL * sin(lean)).toFixed(1), r: 2 }, group);
      }
    });
    this.place = null;
    names.avoid(orbit.querySelectorAll<SVGElement>('.season, .sun-name'), true);
    this.stand();
    document.getElementById('season-orbit-note')!.textContent = still
      ? '北から見下ろした図です。線は、経度0°の向きで、黄は1周目、青は2周目です。近日点では、0°か、その裏側の180°が、いつも太陽を向きます。暗い半分が夜です。'
      : '北から見下ろした図です。反時計回りに進み、季節の名前は北半球のものです(南半球では逆)。点は北極で、軸は、いつも同じ向きに傾いています。暗い半分が夜です。扇形の面積は、季節の長さに比例します。';
    this.timetable();
  }

  // 軌道の図に、選んである日時の位置を描く
  private stand(): void {
    const { kind, clock: { date }, names } = this;
    const { width, height } = this.orbit.viewBox.baseVal;
    const [x, y] = this.spot(sunAt(kind, date));
    const now = Math.abs(date - Date.now()) < DAY;
    this.place?.remove();
    this.place = draw('g', { transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` }, this.orbit);
    draw('circle', { class: 'now', r: 5.5 }, this.place);
    names.add('now', now ? 'いま' : slashed(date), 7, this.place);
    names.move('now', x, y);
    this.today.classList.toggle('hidden', now);
    names.arrange(width / 2, height / 2);
  }

  // 季節の変わり目と、太陽にいちばん近い日・遠い日。日付を選ぶと、その日に移る
  private timetable(): void {
    const { kind, year: { turns, near, far } } = this;
    const rows: { at: number; name: string; span: string; near: boolean }[] = slow(kind) ? []
      : TURNS.map((name, i) => ({ at: turns[i], name, span: `${SEASONS[i][0]} ${cycleText((turns[i + 1] - turns[i]) / DAY)}`, near: false }));
    for (const [at, name] of slow(kind) ? [0, 1, 2, 3].map((i) => [this.suns[((COLS - 1) / 4) * i].date, i % 2 ? '遠日点' : '近日点'] as const) : [[near, '近日点'], [far, '遠日点']] as const) {
      if (at !== null) rows.push({ at, name, span: '', near: true });
    }
    rows.sort((a, b) => a.at - b.at);
    this.list.replaceChildren(...rows.map(({ at, name, span, near: close }) => {
      const row = make('tr');
      const sun = sunAt(kind, at);
      const words = whenText(at, grainOf(kind, at, close));
      const cell = make('td');
      if (at >= FIRST_DATE && at <= LAST_DATE) {
        const button = make('button', words);
        button.title = 'この日付に移る';
        button.addEventListener('click', () => { // 季節が変わった、すぐあとの日時にする
          this.clock.set(at + 60000);
          this.stand();
          this.draft();
          this.read({});
        });
        cell.append(button);
      } else cell.textContent = words;
      row.append(make('th', name), cell, make('td', span || distanceText(sun.au * AU_KM)), make('td', three(sun.flux)));
      return row;
    }));
  }

  // ---- 緯度ごとの日の当たり方 --------------------------------------------------
  private fill(): void {
    const { kind, suns } = this;
    if (slow(kind)) {
      this.cells = [Slow.WIDE + 1, Slow.TALL];
      const [wide, tall] = this.cells;
      const { mean } = slowSun();
      this.values = Float32Array.from({ length: wide * tall }, (_, n) => mean[Math.floor(n / wide) * Slow.WIDE + ((n % wide) % Slow.WIDE)]);
      this.most = ticksOf(peakOf(kind, suns[0].date)).high;
      return;
    }
    this.cells = [COLS, ROWS];
    const values = (this.values = new Float32Array(COLS * ROWS));
    const light = this.mark === 'sun';
    this.most = light ? ticksOf(peakOf(kind, this.clock.date)).high : 1;
    for (let i = 0, n = 0; i < ROWS; i++) {
      const lat = uprightOf(kind, 90 - i);
      for (let j = 0; j < COLS; j++) values[n++] = light ? dailySun(suns[j], lat) : halfDay(kind, suns[j], lat) / PI;
    }
  }

  private chart(): void {
    const { kind, frame, canvas, width, height, room, inks } = this;
    const still = slow(kind);
    for (const button of this.marks) button.setAttribute('aria-pressed', String(button.dataset.mark === this.mark));
    document.getElementById('season-map-head')!.textContent = still ? '場所ごとの、1日の平均の日光' : '緯度ごとの、1年の日の当たり方';
    this.label();
    this.fill();
    const [wide, tall] = this.cells;
    frame.style.cssText = `width: ${width}px; height: ${height}px`;
    // 升目の真ん中が、図の端に合うように置き、はみ出した分は切る
    const [cell, down] = [room / (wide - 1), (height - PAD.top - PAD.bottom) / (tall - 1)];
    canvas.style.cssText = `left: ${PAD.left - cell / 2}px; top: ${PAD.top - down / 2}px; width: ${cell * wide}px; height: ${down * tall}px; clip-path: inset(${down / 2}px ${cell / 2}px)`;
    [canvas.width, canvas.height] = [wide, tall];
    const c = canvas.getContext('2d')!;
    const image = c.createImageData(wide, tall);
    for (let n = 0; n < this.values.length; n++) {
      const ink = 3 * round(255 * clamp(this.values[n] / this.most, 0, 1));
      for (let k = 0; k < 3; k++) image.data[4 * n + k] = inks[ink + k];
      image.data[4 * n + 3] = 255;
    }
    c.putImageData(image, 0, 0);
    this.overlay();
    this.explain();
    this.draft();
    this.read({});
  }

  private overlay(): void {
    const { kind, plot, width, height, room, suns, most, mark, year: { turns } } = this;
    const still = slow(kind);
    const [wide, tall] = this.cells;
    const deep = height - PAD.top - PAD.bottom;
    const y = (lat: number) => PAD.top + (deep * (90 - lat)) / 180;
    plot.setAttribute('viewBox', `0 0 ${width} ${height}`);
    plot.setAttribute('aria-label', `${BODIES[kind].name}の${still ? '場所ごとの、1日の平均の日光。矢印のキーで、経度と緯度を選べます' : '緯度と日付ごとの、日の当たり方。矢印のキーで、日付と緯度を選べます'}`);
    plot.replaceChildren();
    const write = (words: string, x: number, at: number, name = '') => { draw('text', { class: `axis ${name}`, x: x.toFixed(1), y: at.toFixed(1) }, plot).textContent = words; };
    for (const lat of [90, 60, 30, 0, -30, -60, -90]) {
      if (lat % 90 || !lat) draw('path', { class: 'grid', d: `M${PAD.left} ${y(lat).toFixed(1)}h${room}` }, plot);
      write(Math.abs(lat) === 90 ? (lat > 0 ? '北極' : '南極') : lat ? `${lat > 0 ? '北' : '南'}${Math.abs(lat)}°` : '赤道', PAD.left - 5, clamp(y(lat) + 3.5, PAD.top + 8, PAD.top + deep), 'end');
    }
    // 凡例の目盛りの値になる所の線
    const ticks = mark === 'day' && !still ? [0.25, 0.5, 0.75] : ticksOf(most).ticks.slice(1).filter((tick) => tick < most);
    for (const tick of ticks) draw('path', { class: `level ${tick > 0.5 * most ? 'dark' : ''}`, d: contour(this.values, wide, tall, tick, PAD.left, PAD.top, room, deep) }, plot);
    // 1年の平均の帯
    const side = width - PAD.right + STRIP.off;
    const fade = draw('linearGradient', { id: 'season-mean', x1: 0, x2: 0, y1: 0, y2: 1 }, draw('defs', {}, plot));
    for (let i = 0; i < tall; i += still ? 1 : 5) draw('stop', { offset: i / (tall - 1), 'stop-color': `rgb(${this.ink(this.meanOf(i) / most)})` }, fade);
    draw('rect', { x: side, y: PAD.top, width: STRIP.wide, height: deep, rx: 2, fill: 'url(#season-mean)' }, plot);
    write(still ? '平均' : '年平均', side + STRIP.wide / 2, height - PAD.bottom + 13);

    if (still) {
      for (const lon of [-180, -90, 0, 90, 180]) {
        const x = PAD.left + (room * (lon + 180)) / 360;
        if (Math.abs(lon) < 180) draw('path', { class: 'grid', d: `M${x.toFixed(1)} ${PAD.top}v${deep}` }, plot);
        write(width < 420 ? lonText(lon).replace(/経度?/, '') : lonText(lon), x, height - PAD.bottom + 13, lon === 180 && width >= 420 ? 'end' : '');
      }
    } else {
      const at = (date: number) => PAD.left + room * this.across(date);
      const tight = Math.min(...[1, 2, 3, 4].map((i) => at(turns[i]) - at(turns[i - 1]))) - 4;
      const dates = (['day', 'month', 'year'] as const) // 狭ければ、月か年までにする
        .map((least) => turns.map((date) => {
          const grain = [grainOf(kind, date, false), least].reduce((a, b) => (GRAINS.indexOf(a) > GRAINS.indexOf(b) ? a : b));
          return grain === 'year' ? whenText(date, grain).replace('ごろ', '') : slashed(date).split('/').slice(0, grain === 'day' ? 3 : 2).join('/');
        }))
        .find((words, i) => i === 2 || words.every((word) => wideOf(word, 10) < tight))!;
      [...TURNS, TURNS[0]].forEach((name, i) => {
        const x = at(turns[i]);
        if (i % 4) draw('path', { class: 'grid', d: `M${x.toFixed(1)} ${PAD.top}v${deep}` }, plot);
        write(name, x, height - PAD.bottom + 13, i === 4 ? 'end' : '');
        write(dates[i], x, height - PAD.bottom + 25, 'small');
      });
      const chartedAt = (lat: number | null) => (lat === null ? null : uprightOf(kind, lat, true));
      const trace = (name: string, lat: (sun: Sun) => number | null) => {
        let d = '';
        let last: number | null = null; // 春分と秋分では、反対の極へ移るので、線を切る
        suns.forEach((sun, i) => {
          const value = chartedAt(lat(sun));
          if (value !== null) d += `${last !== null && Math.abs(value - last) < 90 ? 'L' : 'M'}${(PAD.left + (room * i) / (COLS - 1)).toFixed(1)} ${y(value).toFixed(1)}`;
          last = value;
        });
        if (d) for (const back of ['back ', '']) draw('path', { class: `${back}${name}`, d }, plot);
      };
      trace('white', (sun) => edgeOf(kind, sun, true));
      trace('polar', (sun) => edgeOf(kind, sun, false));
      trace('noon', ({ lat }) => lat);
      const lean = leanOf(kind, this.clock.date);
      if (lean > FLAT) for (const [turn, sign] of [[1, 1], [3, -1]] as const) {
        const sun = sunAt(kind, turns[turn]);
        for (const [full, words] of [[true, '白夜'], [false, '極夜']] as const) {
          const edge = chartedAt(edgeOf(kind, sun, full));
          if (edge === null) continue;
          const end = full ? 90 * sign : -90 * sign;
          if (Math.abs(y(edge) - y(end)) > 15) write(words, at(turns[turn]), (y(edge) + y(end)) / 2 + 4, 'name');
        }
      }
    }
    this.cross = draw('g', { class: 'cross' }, plot);
  }

  private ink(share: number): string {
    const at = 3 * round(255 * clamp(share, 0, 1));
    return [...this.inks.subarray(at, at + 3)].join(' ');
  }

  // 色の図の、上から i 番目の緯度の、横の平均。右の端は左の端と同じ所なので、数えない
  private meanOf(i: number): number {
    const [wide] = this.cells;
    let sum = 0;
    for (let j = 0; j < wide - 1; j++) sum += this.values[i * wide + j];
    return sum / (wide - 1);
  }

  private explain(): void {
    const { kind, mark, most } = this;
    const still = slow(kind);
    const bar = make('i');
    bar.style.background = `linear-gradient(90deg, ${SUN_COLORS.map(([at, color]) => `${color} ${100 * at}%`).join(', ')})`;
    const ticks: [share: number, words: string][] = mark === 'day' && !still ? [0, 0.25, 0.5, 0.75, 1].map((share) => [share, share ? lengthText(share * dayOf(kind)) : '0'])
      : ticksOf(most).ticks.map((tick, i, all) => [tick / most, number(tick, Math.max(...all.map((one) => (String(one).split('.')[1] ?? '').length))) + (i === all.length - 1 ? ' W/m²' : '')]);
    this.legend.replaceChildren(bar, ...ticks.map(([share, words]) => {
      const label = make('span', words);
      label.style.left = `${100 * share}%`;
      return label;
    }), this.now);
    const key = (name: string, words: string) => {
      const node = make('span', words);
      node.prepend(make('i', '', name));
      return node;
    };
    const lean = leanOf(kind, this.clock.date);
    document.getElementById('season-keys')!.replaceChildren(...(still ? [] : [
      key('noon', '太陽が真上に来る緯度'), ...(lean > 1 ? [key('white', '白夜の境'), key('polar', '極夜の境')] : []),
    ]), make('span', still ? '細い線は、凡例の目盛りの値の所。1日(昼と夜の1回り)は、公転の2回分' : '細い線は、凡例の目盛りの値の所'));
  }

  // ---- 選んだ緯度の移り変わり --------------------------------------------------
  private draft(): void {
    const { kind, trend, width, room, suns, lat, lon, mark, year: { turns, near, far } } = this;
    const still = slow(kind);
    const light = still || mark === 'sun';
    const height = round(clamp(0.2 * width, 130, 190));
    trend.setAttribute('viewBox', `0 0 ${width} ${height}`);
    trend.style.cssText = `width: ${width}px; height: ${height}px`;
    trend.replaceChildren();
    const long = dayOf(kind);
    const unit = light ? 'W/m²' : long < 72 ? '時間' : '日';
    const whole = long < 72 ? long : long / 24;
    const upright = uprightOf(kind, lat);
    const worth = (sun: Sun, twin: boolean) => (still ? lightAt(sun, upright, twin ? lon + 90 : lon) : light ? dailySun(sun, twin ? -upright : upright) : (whole * halfDay(kind, sun, twin ? -upright : upright)) / PI);
    const lines = (still || lat ? [true, false] : [false]).map((twin) => ({
      twin, name: still ? `${latText(lat)} ${lonText(twin ? ((lon + 270) % 360) - 180 : lon)}` : latText(twin ? -lat : lat), values: suns.map((sun) => worth(sun, twin)),
    }));
    document.getElementById('season-trend-head')!.textContent = still ? `${latText(lat)}・${lonText(lon)}の1日(地球の${number(long / 24)}日)に、地面が受ける日光` : `${latText(lat)}の、${light ? '1日の平均の日光' : '昼の長さ'}の移り変わり`;
    const { high, ticks } = light ? ticksOf(Math.max(1e-6, ...lines.flatMap(({ values }) => values))) : { high: whole, ticks: [0, 0.25, 0.5, 0.75, 1].map((share) => share * whole) };
    const deep = height - TREND.top - TREND.bottom;
    const x = (i: number) => PAD.left + (room * i) / (COLS - 1);
    const y = (value: number) => TREND.top + deep * (1 - value / high);
    const write = (words: string, at: number, down: number, name = '') => { draw('text', { class: `axis ${name}`, x: at.toFixed(1), y: down.toFixed(1) }, trend).textContent = words; };
    const fine = light ? Math.max(...ticks.map((tick) => (String(tick).split('.')[1] ?? '').length)) : whole < 100 ? 1 : 0;
    for (const tick of ticks) {
      draw('path', { class: 'grid', d: `M${PAD.left} ${y(tick).toFixed(1)}h${room}` }, trend);
      write(number(tick, fine), PAD.left - 5, y(tick) + 3.5, 'end');
    }
    write(unit, PAD.left - 5, 9, 'end');
    const flag = (at: number, words: string, name: string, down: number) => {
      draw('path', { class: name, d: `M${at.toFixed(1)} ${TREND.top}v${deep}` }, trend);
      write(words, clamp(at, PAD.left + 14, width - PAD.right - 4), down);
    };
    const quarter = (COLS - 1) / 4;
    if (still) ['近日点', '遠日点', '近日点', '遠日点', '近日点'].forEach((words, i) => flag(x(quarter * i), words, 'grid', height - 4));
    else {
      [...TURNS, TURNS[0]].forEach((words, i) => flag(PAD.left + room * this.across(turns[i]), words, 'grid', height - 4));
      for (const [at, words] of [[near, '近日点'], [far, '遠日点']] as const) if (at !== null) flag(PAD.left + room * this.across(at), words, 'apse', 11);
    }
    for (const { twin, values } of lines) draw('path', { class: twin ? 'line twin' : 'line', d: `M${values.map((value, i) => `${x(i).toFixed(1)} ${y(value).toFixed(1)}`).join('L')}` }, trend);
    // 名前は、線のすぐ上・下・右・左の、どの線とも重ならない所のうち、線がいちばん高い所の近くに書く
    const taken: [left: number, right: number, top: number, bottom: number][] = [];
    for (const { twin, name, values } of [...lines].reverse()) {
      const peak = values.indexOf(Math.max(...values));
      const long = wideOf(name, 11) / 2 + 4;
      const [reach, gap] = [long, 12].map((px) => Math.ceil((px * (COLS - 1)) / room));
      let [best, least] = [[x(peak), TREND.top + 12], Infinity];
      for (let i = 0; i < COLS; i += 4) for (const [shift, off, extra] of [[0, -6, 0], [0, 16, 8], [reach + gap, 4, 12], [-reach - gap, 4, 12]]) {
        const [middle, base] = [i + shift, y(values[i]) + off];
        const [top, bottom] = [base - 11, base + 3];
        if (middle < reach || middle > COLS - 1 - reach || top < TREND.top - 4 || bottom > height - TREND.bottom) continue;
        const crossed = lines.some((one) => one.values.slice(middle - reach, middle + reach + 1).some((value) => y(value) > top && y(value) < bottom));
        const cost = Math.abs(i - peak) + extra + (crossed ? 1000 : 0) + (taken.some(([a, b, c, d]) => x(middle) + long > a && x(middle) - long < b && bottom > c && top < d) ? 1000 : 0);
        if (cost < least) [best, least] = [[x(middle), base], cost];
      }
      taken.push([best[0] - long, best[0] + long, best[1] - 11, best[1] + 3]);
      draw('text', { class: twin ? 'name twin' : 'name', x: best[0].toFixed(1), y: best[1].toFixed(1) }, trend).textContent = name;
    }
    this.stroke = draw('g', { class: 'cross' }, trend);
  }

  // 図の中の印を、読んでいる所へ動かし、値を書く
  private read(point: Point): void {
    const { kind, suns, room, width, height, mark, most } = this;
    const still = slow(kind);
    const { lat = this.lat, lon = this.lon, date = this.clock.date } = point;
    const sun = sunAt(kind, date);
    const upright = uprightOf(kind, lat);
    const deep = height - PAD.top - PAD.bottom;
    const [x, y] = [PAD.left + room * clamp(still ? (lon + 180) / 360 : this.across(date), 0, 1), PAD.top + (deep * (90 - lat)) / 180];
    this.cross!.replaceChildren();
    draw('path', { d: `M${x.toFixed(1)} ${PAD.top}v${deep}M${PAD.left} ${y.toFixed(1)}h${room}` }, this.cross!);
    draw('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: 5.5 }, this.cross!);
    draw('path', { class: 'pin', d: `M${width - PAD.right + STRIP.off + STRIP.wide} ${y.toFixed(1)}l6 -4v8z` }, this.cross!);
    const when = PAD.left + room * clamp(this.across(date), 0, 1);
    const tall = this.trend.viewBox.baseVal.height;
    this.stroke!.replaceChildren();
    draw('path', { d: `M${when.toFixed(1)} ${TREND.top}v${tall - TREND.top - TREND.bottom}` }, this.stroke!);

    const head = make('b', `${BODIES[kind].name} ┆ ${latText(lat)}${still ? `・${lonText(lon)}` : ''}`);
    const half = halfDay(kind, sun, upright);
    const grain = grainOf(kind, date, false);
    const known = date >= FIRST_DATE && date <= LAST_DATE;
    if (still) {
      const mean = slowSun().at(upright, lon);
      this.now.style.left = `${clamp((100 * mean) / most, 0, 100)}%`;
      const up = lightAt(sun, upright, lon);
      const since = (date - suns[0].date) / DAY;
      this.reading.replaceChildren(head, ` 1日の平均 ${three(mean)} W/m²。${whenText(date, 'day')}(${since < yearMs(kind) / DAY ? '1' : '2'}周目の、近日点から${number(since % (yearMs(kind) / DAY))}日後)には、${up ? `太陽の高さ ${number((Math.asin(clamp(up / sun.flux, 0, 1)) * 180) / PI)}°、${three(up)} W/m²` : '夜'}`);
      return;
    }
    const mean = dailySun(sun, upright);
    this.now.style.left = `${clamp(100 * (mark === 'sun' ? mean / most : half / PI), 0, 100)}%`;
    const high = 90 - Math.abs(upright - sun.lat);
    const row = clamp(round(90 - lat), 0, ROWS - 1);
    this.reading.replaceChildren(head, ` ${whenText(date, known ? 'day' : grain)}(Ls ${lsText(sun.turn)}、${lat < 0 ? '南半球' : '北半球'}の${seasonOf(sun.turn, lat < 0)})。1日の平均 ${three(mean)} W/m²、`
      + `${half === 0 ? '1日じゅう夜(極夜)' : half === PI ? '1日じゅう昼(白夜)' : `昼 ${lengthText((dayOf(kind) * half) / PI)}`}、正午の太陽の高さ ${high < 0 ? `地平線の下 ${number(-high)}` : number(high)}°。1年の平均は ${three(mark === 'sun' ? this.meanOf(row) : this.yearly(upright))} W/m²`,
    ...(known ? [] : [make('small', '暦の範囲(1950〜2050年)の外なので、日付は、ここへは移せません')]), ...(shadeOf(kind, sun) ? [make('small', '惑星の影に入って暗くなる分(食)は、引いていません。惑星に向いた側では、これより少なくなります')] : []));
  }

  // 実習(FR-84)で読む値。図の下に書いてある、選んだ緯度の1年の平均。自転と公転の合う水星・金星では、読まない
  get state(): { kind: BodyKind; lat: number; mean: number } | null {
    const { kind, lat, suns } = this;
    if (!suns.length || slow(kind)) return null;
    return { kind, lat, mean: this.mark === 'sun' ? this.meanOf(clamp(round(90 - lat), 0, ROWS - 1)) : this.yearly(uprightOf(kind, lat)) };
  }

  // 1年の平均の日光。昼の長さを塗っているときに使う。lat は、地面の向きの緯度
  private yearly(lat: number): number {
    return this.suns.slice(1).reduce((sum, sun) => sum + dailySun(sun, lat), 0) / (COLS - 1);
  }

  // ---- 惑星の季節の長さくらべ --------------------------------------------------
  private compare(): void {
    const { bars, width, kind, clock: { date } } = this;
    const [LEFT, RIGHT, ROW] = [width < 420 ? 48 : 96, 52, 27];
    const room = width - LEFT - RIGHT;
    bars.setAttribute('viewBox', `0 0 ${width} ${ROW * PLANETS.length + 4}`);
    bars.style.height = `${ROW * PLANETS.length + 4}px`;
    bars.replaceChildren(...PLANETS.map((planet, n) => {
      const { tilt, year, spans } = summaryOf(planet);
      const row = draw('g', { class: planet === kind ? 'row chosen' : 'row', transform: `translate(0 ${ROW * n + 2})` }, bars);
      draw('rect', { class: 'back', width, height: ROW - 2, rx: 5 }, row);
      const write = (words: string, x: number, name = '', fill = '') => { draw('text', { class: name, x: x.toFixed(1), y: 18, style: fill && `fill: ${fill}` }, row).textContent = words; };
      write(width < 420 ? BODIES[planet].name : `${BODIES[planet].name} ${number(tilt, tilt < 1 ? 2 : 1)}°`, 6, 'body');
      write(cycleText(year), width - 6, 'end');
      if (!spans) write('軸がほぼまっすぐで、季節はない', LEFT + 4, 'none');
      else {
        const total = spans.reduce((sum, span) => sum + span);
        let x = LEFT;
        spans.forEach((span, i) => {
          const [name, color] = SEASONS[i];
          const wide = (room * span) / total;
          draw('rect', { x: (x + (i ? 1 : 0)).toFixed(1), y: 6, width: (wide - (i ? 1 : 0)).toFixed(1), height: 16, fill: color, rx: 1.5 }, row);
          write(`${name}${width < 420 ? '' : ' '}${cycleText(span)}`, x + wide / 2, 'span', inkOn(color));
          x += wide;
        });
        const { turns } = yearAt(planet, date);
        const at = LEFT + (room * (date - turns[0])) / (turns[4] - turns[0]);
        draw('path', { class: 'now', d: `M${at.toFixed(1)} 7l-4 -6.5h8z` }, row);
      }
      row.addEventListener('click', () => this.onPick(planet));
      return row;
    }));
  }

  // 全部の天体の表。開いているときだけ書く
  private tabulate(): void {
    const box = this.table.closest('details')!;
    if (!box.open) return;
    if (!this.table.childElementCount) this.table.replaceChildren(...ORDER.map((kind) => {
      const { tilt, year, day, spans, most, least, middle, poles } = summaryOf(kind);
      const row = make('tr');
      row.dataset.kind = kind;
      row.append(make('th', BODIES[kind].name), ...[
        `${number(tilt, tilt < 1 ? 2 : 1)}°`, cycleText(year), lengthText(day), ...(spans ?? [null, null, null, null]).map((span) => (span === null ? '─' : cycleText(span))), three(most), three(least), three(middle), three(poles),
      ].map((words) => make('td', words)));
      row.addEventListener('click', () => this.onPick(kind));
      return row;
    }));
    for (const row of this.table.children) row.classList.toggle('chosen', (row as HTMLElement).dataset.kind === this.kind);
  }
}

// 軸の傾きの、小さな絵。点が北極、矢印が自転の向き。逆向きに回る天体では、90度より大きく傾けて描き、北極は反対の端になる
function glyph(tilt: number): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '-21 -21 42 42');
  const group = draw('g', { transform: `rotate(${tilt.toFixed(1)})` }, svg);
  draw('circle', { class: 'ball', r: 12 }, group);
  draw('path', { class: 'belt', d: 'M-12 0A12 4 0 0 0 12 0' }, group);
  draw('path', { class: 'spin', d: 'M1 0.2L7.5 3.4L1.2 7.2Z' }, group);
  draw('path', { class: 'axis', d: 'M0 -19V-12M0 12V19' }, group);
  draw('circle', { class: 'north', cy: tilt > 90 ? 12 : -12, r: 2.4 }, group);
  return svg;
}

// 升目の値が level になる所の線。升目ごとに、辺の上の点を結ぶ
function contour(values: Float32Array, wide: number, tall: number, level: number, left: number, top: number, across: number, deep: number): string {
  const step = wide > 200 ? 2 : 1;
  const [sx, sy] = [across / (wide - 1), deep / (tall - 1)];
  const parts: string[] = [];
  for (let i = 0; i + step < tall; i += step) {
    for (let j = 0; j + step < wide; j += step) {
      const corners = [[i, j], [i, j + step], [i + step, j + step], [i + step, j]].map(([row, col]) => [row, col, values[row * wide + col] - level]);
      const cuts: string[] = [];
      for (let k = 0; k < 4; k++) {
        const [a, b] = [corners[k], corners[(k + 1) % 4]];
        if (a[2] >= 0 === b[2] >= 0) continue;
        const part = a[2] / (a[2] - b[2]);
        cuts.push(`${(left + sx * (a[1] + part * (b[1] - a[1]))).toFixed(1)} ${(top + sy * (a[0] + part * (b[0] - a[0]))).toFixed(1)}`);
      }
      for (let k = 0; k + 1 < cuts.length; k += 2) parts.push(`M${cuts[k]}L${cuts[k + 1]}`);
    }
  }
  return parts.join('');
}
