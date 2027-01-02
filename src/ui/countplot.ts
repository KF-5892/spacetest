import { EDGES, MODELS, estimate, fullAt, madeBy } from '../sky/craters';
import type { Counted, Model } from '../sky/craters';
import type { Known } from '../sky/patches';
import { yearsText } from '../sky/strata';
import { draw, make } from './figure';
import { number, three } from './words';

// ============================================================
// クレーターの大きさと数の図(FR-87)。研究で使われる、累積の図
//  - 横は直径、縦は、それより大きいクレーターの、100万 km² あたりの個数。どちらも、対数の目盛り
//  - 点は、研究と同じ刻みの直径ごと。縦の棒は、数の偶然のばらつき(±√n)
//  - 細い線は、同じ年齢の土地の線。名前は、数えた点から遠いほうの端から、点と棒に重ならない所を探して置く
// ============================================================

export interface Look {
  at: Counted;
  model: Model;
  sizes: readonly number[];   // 数える印の直径。下限より小さい物も入れる
  area: number;               // 数えた面積(km²)
  limit: number;              // 数える大きさの下限
  options: readonly number[]; // 選べる下限
  known: readonly Known[];    // 公表されている密度。答え合わせの前は、空
}

const AGES = [0.01, 0.03, 0.1, 0.3, 1, 2, 3, 3.5, 3.8, 4, 4.2, 4.4];
const [LEFT, RIGHT, TOP, BOTTOM] = [44, 12, 24, 36];
const APART = 18; // 線どうしを、これだけ離す(px)
const REACH = 34; // 点の値を出す、指やマウスからの距離(px)
const MANY: readonly (readonly [value: number, words: string])[] = [[0.1, '0.1'], [1, '1'], [10, '10'], [100, '100'], [1e3, '1,000'], [1e4, '1万'], [1e5, '10万'], [1e6, '100万'], [1e7, '1,000万']];

interface Dot {
  x: number;
  y: number;
  top: number;    // 棒の上の端と、下の端。棒がなければ y と同じ
  bottom: number;
  name: string;
  words: readonly [string, string];
}
let drawn = 0;

export function plotOf({ at, model, sizes, area, limit, options, known }: Look, wide: number): HTMLElement {
  const per = 1e6 / area;
  const tall = Math.round(Math.min(350, Math.max(250, 0.76 * wide)));
  const [from, to] = [0.6 * options[0], Math.max(6 * options[options.length - 1], 1.3 * Math.max(0, ...sizes))];
  const count = (d: number) => sizes.filter((size) => size >= d).length;
  const [low, high] = [0.4 * per, 1.5 * Math.max(1e6 * madeBy(MODELS[at][0], 4.1, from), per * sizes.length)];
  const x = (d: number) => LEFT + ((wide - LEFT - RIGHT) * Math.log(d / from)) / Math.log(to / from);
  const y = (n: number) => TOP + ((tall - TOP - BOTTOM) * Math.log(high / n)) / Math.log(high / low);
  const [right, floor] = [wide - RIGHT, tall - BOTTOM];

  const figure = make('figure', '', 'count-plot');
  const svg = draw('svg', { viewBox: `0 0 ${wide} ${tall}`, width: wide, height: tall, role: 'img', 'aria-label': 'クレーターの大きさと数の図。横は直径、縦は、それより大きいクレーターの、100万 km² あたりの個数' }, figure);
  const clip = `count-plot-${++drawn}`;
  draw('rect', { x: LEFT, y: TOP, width: right - LEFT, height: floor - TOP }, draw('clipPath', { id: clip }, svg));
  const say = (words: string, set: Record<string, string | number>) => { draw('text', set, svg).textContent = words; };

  // 目盛り
  for (const [value, words] of MANY) {
    if (value < low || value > high) continue;
    draw('path', { class: 'grid', d: `M${LEFT} ${y(value)}H${right}` }, svg);
    say(words, { class: 'tick', x: LEFT - 6, y: y(value) + 4, 'text-anchor': 'end' });
  }
  for (const d of [1, 2, 5, 10, 20, 50, 100, 200]) {
    if (d < from || d > to) continue;
    draw('path', { class: 'grid', d: `M${x(d)} ${TOP}V${floor}` }, svg);
    say(String(d), { class: 'tick', x: x(d), y: floor + 15, 'text-anchor': 'middle' });
  }
  say('直径(km)', { class: 'tick', x: right, y: tall - 5, 'text-anchor': 'end' });
  say(wide < 270 ? '100万 km² あたりの個数(累積)' : '100万 km² あたりの、これ以上の大きさの個数', { class: 'tick', x: 2, y: 12 });
  draw('rect', { class: 'below', x: LEFT, y: TOP, width: Math.max(0, x(limit) - LEFT), height: floor - TOP }, svg);

  // 点。数のばらつきを、縦の棒で付ける。描くのは、線のあと
  const many = count(limit);
  const dots: Dot[] = [];
  const put = (d: number, density: number, error: number, name: string, words: readonly [string, string]) => {
    dots.push({ x: x(d), y: y(density), top: y(density + error), bottom: Math.min(floor, y(Math.max(low, density - error))), name, words });
  };
  const mine = (d: number, name: string) => {
    const n = count(d);
    if (n) put(d, n * per, Math.sqrt(n) * per, name, [`${number(d, d % 1 ? 1 : 0)} km 以上: ${n}個`, `100万 km² あたり ${three(n * per)} ± ${three(Math.sqrt(n) * per)}`]);
  };
  EDGES.forEach((d, i) => {
    if (d >= from && d !== limit && count(d) > count(EDGES[i + 1] ?? Infinity)) mine(d, d < limit ? 'dot small' : 'dot');
  });
  mine(limit, 'now');
  for (const { what, text, dot } of known) if (dot) put(...dot, 'known', [what, `100万 km² あたり ${text}`]);

  // 線を1本引く。名前は、線に沿わせて、始め(左上)か終わり(右下)から、点と棒に重ならない所を探して置く。なければ省く
  const lines = draw('g', { 'clip-path': `url(#${clip})` }, svg);
  const line = (density: (d: number) => number, name: string, words: string, atEnd: boolean) => {
    const points = Array.from({ length: 61 }, (_, i) => from * (to / from) ** (i / 60)).map((d) => [x(d), y(1e6 * density(d))] as const);
    draw('path', { class: name, d: `M${points.map(([a, b]) => `${a.toFixed(1)} ${b.toFixed(1)}`).join('L')}` }, lines);
    const inside = points.filter(([, b]) => b > TOP + 8 && b < floor - 8);
    if (inside.length < 12 || !words) return;
    const long = [...words].reduce((sum, letter) => sum + (letter > '~' ? 11 : 6.5), 0) * (name === 'fit' ? 1.2 : 1);
    const clear = (i: number) => {
      const [start, end] = atEnd ? [inside[i][0] - long, inside[i][0]] : [inside[i][0], inside[i][0] + long];
      return start >= LEFT && end <= right && !dots.some((dot) => {
        if (dot.x < start - 5 || dot.x > end + 5) return false;
        const level = points.reduce((best, one) => (Math.abs(one[0] - dot.x) < Math.abs(best[0] - dot.x) ? one : best))[1];
        return dot.top - 7 < level - 2 && dot.bottom + 7 > level - 16;
      });
    };
    const places = Array.from({ length: inside.length - 6 }, (_, k) => (atEnd ? inside.length - 2 - k : 1 + k));
    const i = places.find(clear);
    if (i === undefined) return;
    const [a, b] = [inside[i], inside[i + (atEnd ? -5 : 5)]];
    const turn = (Math.atan2(Math.abs(b[1] - a[1]), Math.abs(b[0] - a[0])) * 180) / Math.PI;
    say(words, { class: `name ${name}`, transform: `translate(${a[0]} ${a[1]}) rotate(${turn})`, y: -4, 'text-anchor': atEnd ? 'end' : 'start' });
  };
  line(fullAt, 'full', '', true);
  const age = estimate(model, many, area, limit);
  const taken = age.mid === null ? [] : [y(1e6 * madeBy(model, age.mid, limit))];
  for (const t of [...AGES].reverse()) {
    const near = y(1e6 * madeBy(model, t, limit));
    if (taken.some((one) => Math.abs(one - near) < APART)) continue;
    taken.push(near);
    line((d) => madeBy(model, t, d), 'same', `${yearsText(t)}年`, age.mid !== null && t < age.mid);
  }
  const found = age.mid === null ? '' : `${yearsText(age.mid)}年`;
  if (age.mid !== null) line((d) => madeBy(model, age.mid!, d), 'fit', found, false); // 置く所がなくても、凡例には書く

  // 棒を先に描いて、点の下に置く
  for (const { x: a, top, bottom, name } of dots) if (bottom > top) draw('path', { class: `bar ${name}`, d: `M${a} ${top}V${bottom}` }, svg);
  for (const { x: a, y: b, name } of dots) {
    if (name === 'known') draw('path', { class: name, d: `M${a} ${b - 7}l7 7-7 7-7-7z` }, svg);
    else draw('circle', { class: name, cx: a, cy: b, r: name === 'now' ? 5.5 : 4 }, svg);
  }

  // 近くの点の値を出す
  const tip = draw('g', { class: 'tip', visibility: 'hidden' }, svg);
  const box = draw('rect', { rx: 6, height: 38 }, tip);
  const told = [18, 32].map((down) => draw('text', { x: 9, y: down - 2 }, tip));
  const ring = draw('circle', { class: 'ring', r: 9, visibility: 'hidden' }, svg);
  const look = ({ clientX, clientY }: PointerEvent) => {
    const { left, top, width } = svg.getBoundingClientRect();
    const [a, b] = [((clientX - left) * wide) / width, ((clientY - top) * wide) / width];
    const away = dots.map((dot) => Math.hypot(dot.x - a, dot.y - b));
    const i = away.indexOf(Math.min(...away));
    const shown = dots.length > 0 && away[i] < REACH;
    for (const part of [tip, ring]) part.setAttribute('visibility', shown ? 'visible' : 'hidden');
    if (!shown) return;
    const dot = dots[i];
    told.forEach((text, k) => { text.textContent = dot.words[k]; });
    const long = Math.max(...told.map((text) => (text as SVGTextElement).getComputedTextLength())) + 18;
    box.setAttribute('width', String(long));
    tip.setAttribute('transform', `translate(${Math.min(right - long, Math.max(4, dot.x + 14))} ${dot.y > TOP + 56 ? dot.y - 52 : dot.y + 16})`);
    ring.setAttribute('cx', String(dot.x));
    ring.setAttribute('cy', String(dot.y));
  };
  svg.addEventListener('pointermove', (e) => look(e as PointerEvent));
  svg.addEventListener('pointerdown', (e) => look(e as PointerEvent));
  svg.addEventListener('pointerleave', () => { for (const part of [tip, ring]) part.setAttribute('visibility', 'hidden'); });

  const keys = make('figcaption', '', 'count-keys');
  const key = (name: string, words: string) => { const one = make('span', words); one.prepend(make('i', '', name)); return one; };
  keys.append(key('dot', '数えた数(縦の棒は、数の偶然のばらつき)'), ...(found ? [key('fit', `見積もった年齢の線(${found})`)] : []), key('same', '同じ年齢の線'), key('full', '飽和の目安。これより多くは、増えにくい'),
    ...(known.some(({ dot }) => dot) ? [key('known', '公表されている密度')] : []));
  figure.append(keys);
  return figure;
}
