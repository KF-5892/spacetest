import { polesShare } from '../labs';
import type { Values } from '../labs';
import { draw, wideOf } from './figure';
import { number } from './words';

// ============================================================
// 実習(FR-84)の図。考え方の略図と、測った点を公表されている式に重ねるグラフ
//  - 略図の角度や大きさは、見やすいように変えてある。割合をそろえた所には、そう書く
// ============================================================

const WIDE = 340;
const INK = { sun: '#ffd76a', heat: '#ff8f7a', line: '#9fb4d8', gold: '#ffd27f', blue: '#5fb8ff', rock: '#8d8377', cloud: 'rgba(240, 220, 164, 0.16)' };
const { PI, sin, cos, atan2, atan, tan, log10 } = Math;
const RAD = PI / 180;
type At = readonly [x: number, y: number];

const board = (high: number, words: string): SVGElement => {
  const svg = draw('svg', { viewBox: `0 0 ${WIDE} ${high}`, role: 'img', 'aria-label': words, class: 'lab-figure' }, document.createElement('div'));
  return svg;
};
const put = (words: string, [x, y]: At, into: Element, name = ''): void => {
  draw('text', { x: x.toFixed(1), y: y.toFixed(1), ...(name ? { class: name } : {}) }, into).textContent = words;
};
const path = (points: readonly At[]): string => `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`;
const line = (points: readonly At[], color: string, width: number, into: Element, more: Record<string, string | number> = {}): void => {
  draw('path', { d: path(points), fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', ...more }, into);
};
// 矢じり。(x, y) が先で、way は向き(右が0、時計回り、ラジアン)
const head = ([x, y]: At, way: number, color: string, size: number, into: Element): void => {
  const side = (turn: number): At => [x - size * 1.7 * cos(way + turn), y - size * 1.7 * sin(way + turn)];
  draw('path', { d: `${path([[x, y], side(0.45), side(-0.45)])}Z`, fill: color }, into);
};
const arrow = (from: At, to: At, color: string, width: number, into: Element, both = false): void => {
  const way = atan2(to[1] - from[1], to[0] - from[0]);
  const size = 2.5 + 1.5 * width;
  const back = ([x, y]: At, turn: number): At => [x - turn * size * cos(way), y - turn * size * sin(way)];
  line([both ? back(from, -1) : from, back(to, 1)], color, width, into);
  head(to, way, color, size, into);
  if (both) head(from, way + PI, color, size, into);
};
// 中心と半径と、2つの角度(真上が0、時計回り、度)の間の弧
const arc = ([x, y]: At, r: number, from: number, to: number): At[] => Array.from({ length: 33 }, (_, i) => {
  const turn = (from + ((to - from) * i) / 32) * RAD;
  return [x + r * sin(turn), y - r * cos(turn)];
});
const disc = ([cx, cy]: At, r: number, fill: string, into: Element, more: Record<string, string | number> = {}): void => { draw('circle', { cx: cx.toFixed(1), cy: cy.toFixed(1), r, fill, ...more }, into); };

const SKETCHES: Record<string, () => SVGElement> = {
  'mercury-day': () => {
    const svg = board(128, '水星の4つの時点。59日で1回自転してもまだ夜で、88日で真夜中、176日で次の正午になる');
    // 公転の角度と、旗の向き(右が0、反時計回り、度)
    ([['0日', '正午', '旗は太陽のほう', 0, 180], ['59日', '1回自転', 'まだ夜の8時', 240, 180], ['88日', '1回公転', '真夜中', 0, 0], ['176日', '2回公転', '次の正午', 0, 180]] as const).forEach(([days, what, hour, round, flag], i) => {
      const [x, y] = [42.5 + 85 * i, 40];
      const [a, b] = [round * RAD, flag * RAD];
      const at: At = [x + 27 * cos(a), y - 27 * sin(a)];
      disc([x, y], 27, 'none', svg, { stroke: INK.line, 'stroke-opacity': 0.5 });
      disc([x, y], 5, INK.sun, svg);
      line([at, [at[0] + 15 * cos(b), at[1] - 15 * sin(b)]], INK.heat, 2.5, svg);
      disc(at, 7, '#3a3a42', svg);
      draw('path', { d: `${path(arc(at, 7, 180 - round, 360 - round))}Z`, fill: '#d9d2c8' }, svg); // 太陽に照らされた半分
      put(days, [x, 88], svg, 'strong');
      put(what, [x, 104], svg);
      put(hour, [x, 119], svg);
    });
    return svg;
  },

  'venus-heat': () => {
    const svg = board(172, '大気がなければ、赤外線はそのまま宇宙へ逃げる。厚い大気があると、赤外線がさえぎられ、地面の近くに熱がこもる');
    put('大気がないとき', [80, 14], svg, 'strong');
    put('厚い大気があるとき', [255, 14], svg, 'strong');
    for (const x of [10, 180]) draw('rect', { x, y: 148, width: 150, height: 8, fill: INK.rock }, svg);
    arrow([25, 30], [62, 146], INK.sun, 3, svg);
    arrow([98, 146], [98, 30], INK.heat, 3, svg);
    put('日光', [26, 90], svg);
    put('赤外線', [124, 90], svg);
    draw('rect', { x: 180, y: 52, width: 150, height: 96, fill: INK.cloud }, svg);
    line([[180, 52], [330, 52]], '#f0dca4', 2, svg, { 'stroke-dasharray': '7 4' });
    arrow([188, 24], [202, 50], INK.sun, 3, svg);
    arrow([206, 50], [222, 24], INK.sun, 2.4, svg);
    arrow([204, 56], [216, 146], INK.sun, 1, svg);
    put('雲がはね返す', [232, 34], svg, 'start');
    for (const x of [244, 272, 300]) {
      line([[x, 146], [x, 92], [x + 4, 84], [x + 10, 84], [x + 14, 92]], INK.heat, 2.4, svg);
      arrow([x + 14, 92], [x + 14, 140], INK.heat, 2.4, svg);
    }
    arrow([318, 76], [318, 30], INK.heat, 1, svg);
    put('熱がこもる', [266, 74], svg);
    return svg;
  },

  'earth-size': () => {
    const svg = board(196, '太陽の光は平行に届く。2か所の太陽の高さの違いは、地球の中心から見た2か所の間の角度と同じになる');
    const [centre, r, turn] = [[170, 182] as At, 112, 34];
    const on = (angle: number, far: number): At => [centre[0] + far * sin(angle * RAD), centre[1] - far * cos(angle * RAD)];
    draw('path', { d: `${path(arc(centre, r, -82, 82))}`, fill: 'rgba(95, 184, 255, 0.12)', stroke: INK.blue, 'stroke-width': 1.5 }, svg);
    for (const angle of [0, turn]) line([centre, on(angle, r)], INK.line, 1, svg, { 'stroke-dasharray': '3 3' });
    line(arc(centre, r, 0, turn), INK.gold, 3.5, svg);
    for (const [x, y] of [[92, 94], [170, 36], [on(turn, r)[0], on(turn, r + 32)[1] + 4], [280, 120]]) arrow([x, 6], [x, y], INK.sun, 1.4, svg);
    line([on(0, r), on(0, r + 30)], '#ffffff', 3, svg);
    line([on(turn, r), on(turn, r + 32)], '#ffffff', 3, svg);
    const place = on(turn, r);
    line([place, [place[0], place[1] - 46]], INK.sun, 1, svg, { 'stroke-dasharray': '3 3' });
    for (const [at, size] of [[centre, 30], [place, 22]] as const) line(arc(at, size, 0, turn), INK.heat, 2, svg);
    put('同じ角度', [198, 160], svg, 'start');
    put('太陽が真上', [162, 58], svg, 'end');
    put('東京', [place[0] + 12, place[1] + 6], svg, 'start');
    put('測る距離', [on(turn / 2, r + 9)[0] - 2, on(turn / 2, r + 9)[1]], svg);
    put('日光', [84, 20], svg, 'end');
    return svg;
  },

  'earth-pole': () => {
    const svg = board(168, '方位磁針の針を、上下にも動けるようにすると、赤道の近くでは水平になり、北磁極では真下を向く');
    const [centre, r] = [[170, 158] as At, 104];
    draw('path', { d: path(arc(centre, r, -90, 90)), fill: 'rgba(95, 184, 255, 0.12)', stroke: INK.blue, 'stroke-width': 1.5 }, svg);
    for (const angle of [-82, -55, -27, 0, 27, 55, 82]) {
      const side = angle < 0 ? -1 : 1;
      const [up, pole]: [At, At] = [[sin(angle * RAD), -cos(angle * RAD)], [-side * cos(angle * RAD), -side * sin(angle * RAD)]];
      const dip = angle ? atan(2 * tan((90 - Math.abs(angle)) * RAD)) : PI / 2; // 棒磁石の磁場での伏角
      const way: At = [cos(dip) * pole[0] - sin(dip) * up[0], cos(dip) * pole[1] - sin(dip) * up[1]];
      const at: At = [centre[0] + (r + 19) * up[0], centre[1] + (r + 19) * up[1]];
      const tip = (far: number): At => [at[0] + far * way[0], at[1] + far * way[1]];
      if (angle === 55) {
        const flat = atan2(pole[0], -pole[1]) / RAD;
        line([at, [at[0] + 25 * pole[0], at[1] + 25 * pole[1]]], INK.line, 1, svg, { 'stroke-dasharray': '3 3' });
        line(arc(at, 17, flat, flat - dip / RAD), INK.gold, 2, svg);
        put('伏角', [at[0] - 12, at[1] - 22], svg);
      }
      line([tip(-13), at], '#cfe2ff', 3, svg);
      arrow(at, tip(16), INK.heat, 2, svg);
    }
    put('北磁極: 針は真下を向く', [170, 14], svg, 'strong');
    put('赤道の近く:', [334, 104], svg, 'end');
    put('ほぼ水平', [334, 119], svg, 'end');
    return svg;
  },

  'moon-craters': () => {
    const svg = board(206, '小さなクレーターはおわんの形。大きなクレーターは広くて浅く、壁が段になり、平らな底に中央丘がある');
    const ground = (points: readonly At[], base: number): void => {
      draw('path', { d: `${path([...points, [WIDE, base], [0, base]])}Z`, fill: 'rgba(207, 211, 218, 0.16)' }, svg);
      line(points, '#cfd3da', 2, svg);
    };
    put('小さなクレーター: おわんの形', [170, 12], svg, 'strong');
    ground([[0, 50], [88, 49], [110, 41], ...Array.from({ length: 21 }, (_, i): At => [114 + (112 * i) / 20, 84 - 43 * ((i - 10) / 10) ** 2]), [230, 41], [252, 49], [340, 50]], 96);
    arrow([112, 30], [228, 30], INK.gold, 1.5, svg, true);
    put('直径', [170, 26], svg);
    line([[112, 41], [228, 41]], INK.line, 1, svg, { 'stroke-dasharray': '3 3' });
    arrow([170, 42], [170, 83], INK.gold, 1.5, svg, true);
    put('深さ', [177, 64], svg, 'start');
    put('大きなクレーター: 広くて浅い形', [170, 118], svg, 'strong');
    ground([[0, 158], [20, 157], [34, 148], [44, 154], [52, 154], [60, 163], [70, 163], [80, 172], [150, 173], [160, 160], [168, 155], [174, 159], [184, 173], [260, 172], [270, 163], [280, 163], [288, 154], [296, 154], [306, 148], [320, 157], [340, 158]], 190);
    arrow([34, 138], [306, 138], INK.gold, 1.5, svg, true);
    put('直径', [170, 134], svg);
    line([[34, 148], [306, 148]], INK.line, 1, svg, { 'stroke-dasharray': '3 3' });
    arrow([222, 149], [222, 171], INK.gold, 1.2, svg, true);
    put('深さ', [229, 164], svg, 'start');
    put('中央丘', [170, 203], svg);
    put('段になった壁', [44, 203], svg);
    put('平らな底', [250, 203], svg);
    return svg;
  },

  'mars-olympus': () => {
    const svg = board(184, '山の高さと、頂上からふもとまでの水平の長さで、斜面の傾きが決まる。下は、縦と横の割合を実際にそろえた形');
    draw('path', { d: 'M24 112L158 34L166 40H178L186 34L316 112Z', fill: 'rgba(240, 138, 92, 0.22)', stroke: '#f08a5c', 'stroke-width': 2, 'stroke-linejoin': 'round' }, svg);
    arrow([158, 36], [158, 111], INK.gold, 1.5, svg, true);
    put('高さ', [165, 80], svg, 'start');
    arrow([25, 124], [157, 124], INK.gold, 1.5, svg, true);
    put('水平の長さ', [92, 138], svg);
    line(arc([24, 112], 34, 90, 60), INK.heat, 2, svg);
    put('傾き', [63, 106], svg, 'start');
    put('縦を伸ばした図', [334, 20], svg, 'end');
    draw('path', { d: 'M20 170L170 159.6L320 170Z', fill: '#f08a5c' }, svg); // 幅640 km、高さ22.2 km
    put('本当の割合の図', [334, 156], svg, 'end');
    return svg;
  },

  'jupiter-mass': () => {
    const svg = board(164, '地球から見て、イオが木星からいちばん離れた角度と、木星までの距離から、軌道の半径が決まる');
    const [earth, home, r]: [At, At, number] = [[26, 92], [262, 92], 54];
    const moon: At = [home[0], home[1] - r];
    disc(home, r, 'none', svg, { stroke: INK.line, 'stroke-opacity': 0.6 });
    line([earth, home], INK.line, 1, svg, { 'stroke-dasharray': '3 3' });
    line([earth, moon], INK.line, 1, svg, { 'stroke-dasharray': '3 3' });
    line(arc(earth, 74, 90, 90 - atan(r / (home[0] - earth[0])) / RAD), INK.heat, 2, svg);
    arrow([home[0], home[1] - 15], [moon[0], moon[1] + 5], INK.gold, 1.5, svg, true);
    line(arc(home, r, 108, 158), INK.gold, 2, svg);
    head(arc(home, r, 106, 106)[0], PI + 106 * RAD, INK.gold, 6, svg);
    disc(earth, 6, '#7fc4ff', svg);
    disc(home, 15, '#e2c39a', svg);
    disc(moon, 5, '#f3e48b', svg);
    put('地球', [26, 114], svg);
    put('木星', [262, 125], svg);
    put('イオ', [262, 29], svg);
    put('角度', [106, 86], svg, 'start');
    put('地球からの距離', [150, 108], svg);
    put('a', [254, 66], svg, 'end');
    put('1周の時間T', [338, 160], svg, 'end');
    return svg;
  },

  'saturn-gap': () => {
    const svg = board(190, '土星を北から見た図。衛星ミマスが1周する間に、すき間の内側のふちの粒は2周する');
    const [centre, k]: [At, number] = [[44, 95], 0.00082]; // 1 kmの長さ(px)
    const ring = (inner: number, outer: number, color: string): void => {
      disc(centre, ((inner + outer) / 2) * k, 'none', svg, { stroke: color, 'stroke-width': ((outer - inner) * k).toFixed(1) });
    };
    ring(92000, 117568, 'rgba(239, 217, 143, 0.55)');
    ring(122050, 136770, 'rgba(239, 217, 143, 0.35)');
    disc(centre, 60268 * k, '#efd98f', svg);
    disc(centre, 185540 * k, 'none', svg, { stroke: INK.line, 'stroke-dasharray': '4 4' });
    const spot = (km: number, turn: number): At => arc(centre, km * k, turn, turn)[0];
    for (const [km, from, to, color] of [[117568, 118, 70, INK.heat], [185540, 112, 88, INK.gold]] as const) {
      line(arc(centre, km * k, from, to), color, 2.5, svg);
      head(spot(km, to), to * RAD + PI, color, 6, svg);
      disc(spot(km, from), 4.5, '#ffffff', svg);
    }
    put('ミマス: 1周', [206, 116], svg, 'start');
    put('ふちの粒: 2周', [206, 72], svg, 'start');
    line([[202, 68], spot(117568, 74)], INK.line, 1, svg);
    put('割合は、本当の大きさに', [334, 168], svg, 'end');
    put('合わせてあります', [334, 183], svg, 'end');
    return svg;
  },

  'uranus-sun': () => {
    const svg = board(160, '夏至の日の、地球と天王星。地球の北極には斜めから、天王星の北極には、ほぼ真上から日光が当たる');
    for (const [x, tilt, name, color] of [[92, 23.4, '地球', '#7fc4ff'], [262, 97.8, '天王星', '#9fe3e0']] as const) {
      const at: At = [x, 76];
      const way: At = [-sin(tilt * RAD), -cos(tilt * RAD)]; // 北極の向き。太陽は左
      for (const y of [46, 76, 106]) arrow([x - 84, y], [x - 44, y], INK.sun, 1.6, svg);
      disc(at, 36, '#26324a', svg);
      draw('path', { d: `${path(arc(at, 36, 180, 360))}Z`, fill: color, 'fill-opacity': 0.75 }, svg); // 昼の側
      line([[x - 36 * way[1], 76 + 36 * way[0]], [x + 36 * way[1], 76 - 36 * way[0]]], '#ffffff', 1.5, svg, { 'stroke-dasharray': '4 3' });
      line([[x - 48 * way[0], 76 - 48 * way[1]], [x + 48 * way[0], 76 + 48 * way[1]]], INK.heat, 2, svg);
      disc([x + 36 * way[0], 76 + 36 * way[1]], 4, INK.heat, svg, { stroke: '#040914' });
      put(`${name}(${number(tilt)}°)`, [x, 140], svg, 'strong');
    }
    put('北極', [64, 26], svg, 'end');
    put('北極', [214, 96], svg);
    put('赤い線は自転の軸、白い点線は赤道', [170, 156], svg);
    return svg;
  },

  'neptune-heat': () => {
    const svg = board(132, '受ける光に、中からの熱を足した分を、赤外線として出している');
    const at: At = [170, 56];
    disc(at, 44, '#3f5fd0', svg);
    disc(at, 20, 'rgba(255, 143, 122, 0.75)', svg);
    arrow([22, 56], [122, 56], INK.sun, 3, svg);
    arrow([218, 56], [322, 56], INK.heat, 7, svg);
    for (const turn of [-60, 0, 60, 120, 180, 240]) arrow(arc(at, 22, turn, turn)[0], arc(at, 39, turn, turn)[0], INK.heat, 1.6, svg);
    put('受ける光', [66, 42], svg);
    put('出す赤外線', [272, 38], svg);
    put('中の熱', [170, 60], svg, 'dark');
    put('出す赤外線 = 受ける光 + 中からの熱', [170, 124], svg, 'strong');
    return svg;
  },
};

export const sketchOf = (id: string): SVGElement => SKETCHES[id]();

// ---- グラフ ----------------------------------------------------------------

interface Axis {
  name: string;
  low: number;
  high: number;
  ticks: readonly number[];
  log?: boolean;
}
const PAIR = ['#3987e5', '#c98500']; // 2本の線の色。色の見え方が違う人にも、見分けられる組
const ROOM = { left: 38, right: 14, top: 22, bottom: 36 };
const HIGH = 236;

// 枠と目盛りを描き、値から位置を求める道具を返す
function frame(words: string, across: Axis, up: Axis): { svg: SVGElement; at: (x: number, y: number) => At } {
  const svg = board(HIGH, words);
  const share = ({ low, high, log }: Axis, value: number): number => (log ? log10(value / low) / log10(high / low) : (value - low) / (high - low));
  const at = (x: number, y: number): At => [ROOM.left + share(across, x) * (WIDE - ROOM.left - ROOM.right), HIGH - ROOM.bottom - share(up, y) * (HIGH - ROOM.top - ROOM.bottom)];
  for (const tick of up.ticks) {
    const [x, y] = at(across.low, tick);
    line([[x, y], [WIDE - ROOM.right, y]], 'rgba(127, 170, 230, 0.2)', 1, svg);
    put(String(tick), [x - 5, y + 4], svg, 'end tick');
  }
  for (const tick of across.ticks) {
    const [x, y] = at(tick, up.low);
    line([[x, y], [x, y + 4]], 'rgba(127, 170, 230, 0.6)', 1, svg);
    put(String(tick), [x, y + 16], svg, 'tick');
  }
  line([at(across.low, up.low), at(across.high, up.low)], 'rgba(127, 170, 230, 0.6)', 1, svg);
  put(up.name, [4, 12], svg, 'start tick');
  put(across.name, [WIDE - ROOM.right, HIGH - 4], svg, 'end tick');
  return { svg, at };
}

// 測った点と、その名前。side は、名前を置く側
function spot(name: string, [x, y]: At, side: 'start' | 'over' | 'under', svg: SVGElement): void {
  disc([x, y], 5, '#ffffff', svg, { stroke: '#040914', 'stroke-width': 2 });
  const long = wideOf(name, 11) / 2;
  if (side === 'start') put(name, [x + 10, y + 6], svg, 'mine start');
  else put(name, [Math.min(x, WIDE - 4 - long), y + (side === 'over' ? -10 : 19)], svg, 'mine');
}

const GRAPHS: Record<string, (marks: readonly Values[]) => SVGElement> = {
  'moon-craters': (marks) => {
    const { svg, at } = frame('月のクレーターの直径と深さ。測った点と、若いクレーターの平均の線', { name: '直径 (km)', low: 3, high: 300, ticks: [3, 10, 30, 100, 300], log: true }, { name: '深さ (km)', low: 0.5, high: 10, ticks: [0.5, 1, 2, 5, 10], log: true });
    const bowl = (d: number): At => at(d, 0.196 * d ** 1.01);
    const broad = (d: number): At => at(d, 1.044 * d ** 0.301);
    line([bowl(3), bowl(15)], PAIR[0], 2, svg);
    line([bowl(15), bowl(21)], PAIR[0], 2, svg, { 'stroke-dasharray': '2 5' });
    line([broad(15), broad(300)], PAIR[1], 2, svg);
    put('おわんの形', [bowl(5.2)[0] - 8, bowl(5.2)[1] - 6], svg, 'end');
    put('広くて浅い形', [broad(52)[0], broad(52)[1] + 22], svg);
    // 名前は、大きなクレーターでは、線のない側に置く
    ['ハドリーC', 'シャクルトン', 'ティコ', 'クラビウス'].forEach((name, i) => {
      const [wide, deep] = marks[i];
      spot(name, at(wide, deep), !i ? 'start' : i === 1 || deep > 1.044 * wide ** 0.301 ? 'over' : 'under', svg);
    });
    return svg;
  },
  'uranus-sun': ([[pole], [belt], [ours], [middle]]) => {
    const { svg, at } = frame('自転の軸の傾きと、1年の平均の日光の、極と赤道の比。傾きが約55度を超えると、極のほうが多い', { name: '自転の軸の傾き (°)', low: 0, high: 120, ticks: [0, 30, 60, 90, 120] }, { name: '極 ÷ 赤道', low: 0, high: 2, ticks: [0, 0.5, 1, 1.5, 2] });
    line([at(0, 1), at(120, 1)], INK.line, 1.5, svg, { 'stroke-dasharray': '5 4' });
    line(Array.from({ length: 61 }, (_, i) => at(2 * i, polesShare(2 * i))), PAIR[1], 2, svg);
    put('極と赤道が同じ', [at(2, 1)[0], at(2, 1)[1] - 6], svg, 'start');
    put('約55°', [at(56, 1)[0] + 4, at(56, 1)[1] + 16], svg, 'start');
    spot('地球', at(23.4, ours / middle), 'start', svg);
    spot('天王星', at(97.8, pole / belt), 'over', svg);
    return svg;
  },
};

// 測った値を重ねたグラフ。ない題では null
export function graphOf(id: string, marks: readonly Values[]): HTMLElement | null {
  const graph = GRAPHS[id]?.(marks);
  if (!graph) return null;
  const box = document.createElement('figure');
  const note = document.createElement('figcaption');
  note.textContent = id === 'moon-craters' ? '白い点が、測った値。青と金色の線は、若いクレーターの平均(1977年の論文の式。月のクレーターの研究(2020年)から)。青い点線は、高地でだけ、おわんの形が残る大きさです'
    : '白い点が、測った値。金色の線は、円い軌道とみなして計算した比です';
  box.append(graph, note);
  return box;
}
