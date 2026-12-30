import { tube } from './bridges';
import type { CityName } from './palette';
import { FLAT_ROOF, PLAIN, Solid } from './solid';
import type { SolidData } from './solid';
import { OFFICE } from './unpack';

// 地図のデータにない、塔や像の形。寸法は公表されている値に、位置と向きは地図の輪郭に合わせてある

type Point = [number, number, number];
type Colour = [number, number, number];

export interface Model {
  x: number;
  z: number;
  solid: SolidData;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// 高さ y での値を、点を結んだ折れ線から読む
function along(points: [number, number][], y: number): number {
  let i = 1;
  while (i < points.length - 1 && points[i][0] < y) i++;
  const [[y0, v0], [y1, v1]] = [points[i - 1], points[i]];
  return mix(v0, v1, Math.min(1, Math.max(0, (y - y0) / (y1 - y0))));
}

// 塔の置き場所。平面の上の向き turn と、足もとの標高 ground を受け持つ
class Site {
  readonly out: Solid;
  readonly ground: number;
  private readonly x: number;
  private readonly z: number;
  readonly turn: number;

  constructor(x: number, z: number, ground: number, turn: number) {
    this.x = x;
    this.z = z;
    this.turn = turn;
    this.ground = ground;
    this.out = new Solid(x, z);
    this.out.base = ground;
    this.out.look = PLAIN;
  }

  at(a: number, y: number, b: number): Point {
    const [c, s] = [Math.cos(this.turn), Math.sin(this.turn)];
    return [this.x + a * c - b * s, this.ground + y, this.z + a * s + b * c];
  }

  beam(a: Point, b: Point, width: number): void {
    this.out.top = Math.max(a[1], b[1]) + this.ground;
    tube(this.out, this.at(...a), this.at(...b), width);
  }

  box(a: number, b: number, wide: number, deep: number, bottom: number, top: number, look = PLAIN): void {
    const [x, , z] = this.at(a, 0, b);
    this.out.look = look;
    this.out.top = this.ground + top;
    this.out.box(x, z, wide, deep, this.ground + bottom, this.ground + top, this.turn);
    this.out.look = PLAIN;
  }

  // 高さと半径の並びに沿った、sides 角の回転体。shape は、向きごとの半径の倍率
  lathe(profile: [number, number][], sides: number, a = 0, b = 0, shape: (angle: number, y: number) => number = () => 1): void {
    const { out } = this;
    for (let k = 0; k + 1 < profile.length; k++) {
      const [[y0, r0], [y1, r1]] = [profile[k], profile[k + 1]];
      out.top = this.ground + Math.max(y0, y1);
      for (let i = 0; i < sides; i++) {
        const [t0, t1] = [(i / sides) * 2 * Math.PI, ((i + 1) / sides) * 2 * Math.PI];
        const p = (t: number, y: number, r: number): Point => {
          const q = r * shape(t, y);
          return this.at(a + q * Math.cos(t), y, b + q * Math.sin(t));
        };
        const first = out.vertex(...p(t0, y0, r0));
        out.vertex(...p(t1, y0, r0));
        out.vertex(...p(t1, y1, r1));
        out.vertex(...p(t0, y1, r1));
        out.triangle(first, first + 2, first + 1);
        out.triangle(first, first + 3, first + 2);
      }
    }
  }

  // 断面が四角い、骨組みの柱。中心の線 centre と半幅 half に沿って、四隅の柱と各面の筋交いを組む
  truss(heights: number[], centre: (y: number) => [number, number], half: (y: number) => number, post: number, brace: number, colour: (y: number) => Colour): void {
    const corner = (y: number, i: number): Point => {
      const [a, b] = centre(y);
      const h = half(y);
      return [a + (i === 0 || i === 3 ? -h : h), y, b + (i < 2 ? -h : h)];
    };
    for (let k = 0; k + 1 < heights.length; k++) {
      const [y0, y1] = [heights[k], heights[k + 1]];
      this.out.colour = colour((y0 + y1) / 2);
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        this.beam(corner(y0, i), corner(y1, i), post);
        this.beam(corner(y0, i), corner(y1, j), brace);
        this.beam(corner(y0, j), corner(y1, i), brace);
        this.beam(corner(y1, i), corner(y1, j), brace);
      }
    }
  }

  done(): Model {
    return { x: this.x, z: this.z, solid: this.out.done() };
  }
}

// 東京タワー: 高さ332.6m、脚の間隔88m、展望台は高さ150mと250m。橙と白を7つの帯に塗り分けてある
function tokyoTower(ground: number): Model {
  const site = new Site(-911, 766.5, ground, (34 * Math.PI) / 180);
  const ORANGE: Colour = [226, 82, 44];
  const WHITE: Colour = [236, 234, 230];
  const paint = (y: number): Colour => (Math.floor(y / 47.5) % 2 ? WHITE : ORANGE);
  // 地図の輪郭から読んだ、高さごとの外側の半幅
  const outer: [number, number][] = [[0, 47.5], [20, 38.5], [47.5, 28], [66, 20.8], [77, 17.2], [95, 14.2], [120, 11.3], [142.5, 10], [161, 9.7], [190, 7.6], [217, 5.9], [237.5, 4.7], [249, 4], [262, 2.4]];
  const leg: [number, number][] = [[0, 5.2], [20, 4.4], [47.5, 3.8], [66, 3.4]];
  for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    site.truss([0, 9, 18, 27, 37, 47.5, 57, 66], (y) => [i * (along(outer, y) - along(leg, y)), j * (along(outer, y) - along(leg, y))], (y) => along(leg, y), 1.1, 0.5, paint);
  }
  // 脚と脚を結ぶ、弓なりの梁
  for (let k = 0; k < 4; k++) {
    const turn = (p: Point): Point => (k === 0 ? p : k === 1 ? [-p[2], p[1], p[0]] : k === 2 ? [-p[0], p[1], -p[2]] : [p[2], p[1], -p[0]]);
    for (let i = 0; i < 10; i++) {
      const point = (t: number, up: number): Point => {
        const y = 24 + 17 * (1 - t * t) + up;
        return turn([t * (along(outer, 24) - 8), y, -along(outer, y) + 2]);
      };
      const [a, b] = [-1 + i / 5, -1 + (i + 1) / 5];
      site.out.colour = ORANGE;
      site.beam(point(a, 0), point(b, 0), 0.7);
      site.beam(point(a, 4), point(b, 4), 0.7);
      site.beam(point(a, 0), point(b, 4), 0.4);
      site.beam(point(b, 0), point(a, 4), 0.4);
    }
  }
  site.truss([66, 77, 86, 95, 104, 112, 120, 128, 135, 142.5, 152, 161, 171, 181, 190, 199, 208, 217, 224, 231, 237.5, 244, 250, 256, 262], () => [0, 0], (y) => along(outer, y), 0.95, 0.42, paint);
  // エレベーターの通る中心の柱
  for (const [a, b] of [[20, 47.5], [47.5, 95], [95, 141]]) {
    site.out.colour = paint((a + b) / 2);
    site.box(0, 0, 5.5, 8.5, a, b);
  }
  // 大展望台(2階建て)と、上の展望台
  const deck = (y: number, wide: number, floors: number) => {
    site.out.colour = WHITE;
    site.lathe([[y - 4, 0.5 * wide], [y, 0.71 * wide]], 4, 0, 0, () => 1);
    for (let f = 0; f < floors; f++) {
      const at = y + 5 * f;
      site.out.colour = WHITE;
      site.box(0, 0, wide, wide, at, at + 1.4);
      site.out.colour = [66, 86, 100];
      site.box(0, 0, wide - 0.6, wide - 0.6, at + 1.4, at + 4);
      site.out.colour = WHITE;
      site.box(0, 0, wide + 0.4, wide + 0.4, at + 4, at + 5);
    }
  };
  deck(143, 26.5, 2);
  deck(247, 12.5, 1);
  // アンテナ
  site.truss([262, 268, 274, 280, 285], () => [0, 0], () => 1.5, 0.5, 0.25, paint);
  for (const [a, b, r] of [[285, 300, 0.95], [300, 315, 0.6], [315, 332.6, 0.3]]) {
    site.out.colour = ORANGE;
    site.lathe([[a, r], [b, r * 0.85], [b, 0]], 8);
  }
  // 足もとの建物
  site.out.colour = [214, 206, 194];
  site.box(0.4, 1.8, 76.7, 52.6, -2.5, 21, OFFICE);
  site.out.colour = [150, 148, 144];
  site.box(0.4, 1.8, 75.5, 51.4, 20, 21.1, FLAT_ROOF);
  return site.done();
}

// 東京スカイツリー: 高さ634m。足もとは1辺68mの正三角形で、高さ300mで円になる。展望台は350mと450m
function skytree(ground: number): Model {
  const site = new Site(4996.4, -4943.8, ground, (6 * Math.PI) / 180);
  const WHITE: Colour = [226, 233, 237];
  site.out.colour = WHITE;
  const round: [number, number][] = [[0, 33], [40, 26], [100, 19.6], [200, 14], [300, 11], [345, 10.2], [440, 8.4], [497, 7]];
  // 三角形の角ほど遠い。3つの角が、上へ行くほど丸くなる
  const radius = (t: number, y: number): number => {
    const u = ((t / (2 * Math.PI)) * 3) % 1;
    const triangle = 0.62 / Math.cos((u - 0.5) * ((2 * Math.PI) / 3));
    return along(round, y) * mix(1, triangle * 1.0, Math.max(0, 1 - y / 300) ** 1.2);
  };
  const SIDES = 15;
  const point = (i: number, y: number): Point => {
    const t = (i / SIDES) * 2 * Math.PI;
    const r = radius(t, y);
    return [r * Math.cos(t), y, r * Math.sin(t)];
  };
  const floors = [0, 13, 26, 39, 52, 66, 80, 94, 108, 123, 138, 153, 168, 184, 200, 216, 232, 248, 264, 280, 296, 312, 328, 352, 367, 382, 397, 412, 427, 452, 467, 482, 497];
  for (let k = 0; k + 1 < floors.length; k++) {
    const [y0, y1] = [floors[k], floors[k + 1]];
    const thick = mix(1.7, 0.8, Math.min(1, y0 / 300));
    for (let i = 0; i < SIDES; i++) {
      site.beam(point(i, y0), point(i, y1), thick);
      site.beam(point(i + (k % 2), y0), point(i + 1 - (k % 2), y1), thick * 0.62);
      site.beam(point(i, y1), point(i + 1, y1), thick * 0.55);
    }
  }
  // 中心を通る、コンクリートの円筒(心柱)とエレベーター
  site.out.colour = [186, 194, 200];
  site.lathe([[0, 6.4], [300, 5.4], [497, 4.2]], 12);
  const glass: Colour = [92, 116, 132];
  site.out.colour = WHITE;
  site.lathe([[316, 10], [338, 16.4]], 30);
  site.out.colour = glass;
  site.lathe([[338, 16.6], [351.5, 17.8]], 30);
  site.out.colour = WHITE;
  site.lathe([[351.5, 18.1], [353.5, 18.1], [353.5, 8]], 30);
  site.lathe([[430, 8.6], [441, 11.8]], 30);
  site.out.colour = glass;
  site.lathe([[441, 12.2], [450, 13.2]], 30);
  site.out.colour = WHITE;
  site.lathe([[450, 13.4], [452, 13.4], [452, 6]], 30);
  // アンテナの付く塔
  site.lathe([[497, 7.2], [501, 7.2], [501, 3.4], [545, 3.1], [545, 2.7], [590, 2.5], [590, 2.1], [634, 1.8], [634, 0]], 14);
  for (const y of [512, 524, 536, 556, 568, 580, 600, 611, 622]) site.lathe([[y, 3.9], [y + 2.4, 3.9]], 14);
  return site.done();
}

// エッフェル塔: 高さ330m、足もとは125m四方。展望台は高さ57m・116m・276m
function eiffelTower(ground: number): Model {
  const site = new Site(-1504.4, 415.6, ground, (44.3 * Math.PI) / 180);
  const iron = (y: number): Colour => {
    const t = Math.min(1, y / 300); // 上へ行くほど明るい色に塗られている
    return [mix(118, 152, t), mix(98, 132, t), mix(78, 108, t)];
  };
  const outer: [number, number][] = [[0, 62.4], [14, 53.6], [28, 46], [42, 39.6], [57, 33.8], [72, 29.6], [87, 25.7], [101, 22.2], [116, 19], [132, 16], [150, 13.4], [170, 11.2], [195, 9.2], [220, 7.7], [248, 6.2], [276, 5]];
  const wide: [number, number][] = [[0, 12.8], [28, 10.4], [57, 7.9], [87, 6.2], [116, 5], [150, 4.2], [195, 4.2]];
  for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const centre = (y: number): [number, number] => [i * (along(outer, y) - along(wide, y)), j * (along(outer, y) - along(wide, y))];
    site.truss([2, 9, 16, 23, 30, 37, 44, 51, 57], centre, (y) => along(wide, y), 1.5, 0.62, iron);
    site.truss([61, 68, 75, 82, 89, 96, 103, 110, 116], centre, (y) => along(wide, y), 1.2, 0.5, iron);
    site.truss([120, 127, 134, 141, 149, 157, 166, 175, 185, 195], centre, (y) => along(wide, y), 0.95, 0.42, iron);
    site.out.colour = [196, 186, 168];
    site.box(i * 49.6, j * 49.6, 26, 26, -2.5, 3.2);
  }
  site.truss([195, 202, 209, 216, 223, 230, 237, 244, 251, 258, 265, 271, 276], () => [0, 0], (y) => along(outer, y), 0.9, 0.42, iron);
  // 脚の間の飾りのアーチ
  for (let k = 0; k < 4; k++) {
    const turn = (p: Point): Point => (k === 0 ? p : k === 1 ? [-p[2], p[1], p[0]] : k === 2 ? [-p[0], p[1], -p[2]] : [p[2], p[1], -p[0]]);
    const N = 22;
    for (let i = 0; i < N; i++) {
      const point = (n: number, r: number): Point => {
        const t = Math.PI * (0.04 + (0.92 * n) / N);
        const y = 4 + r * Math.sin(t);
        return turn([r * Math.cos(t), y, -along(outer, y) + 1]);
      };
      site.out.colour = iron(30);
      site.beam(point(i, 37), point(i + 1, 37), 1);
      site.beam(point(i, 42), point(i + 1, 42), 0.8);
      site.beam(point(i, 37), point(i + 1, 42), 0.4);
      site.beam(point(i + 1, 37), point(i, 42), 0.4);
    }
    // 1階と2階の縁の、組んだ梁
    for (const [y, half, high, n] of [[51.5, 35.2, 6, 20], [111, 19.8, 4.6, 12]]) {
      for (let i = 0; i < n; i++) {
        const point = (t: number, up: number): Point => turn([mix(-half, half, t / n), y + up, -half]);
        site.out.colour = iron(y);
        site.beam(point(i, 0), point(i + 1, 0), 0.7);
        site.beam(point(i, 0), point(i + 1, high), 0.4);
        site.beam(point(i + 1, 0), point(i, high), 0.4);
      }
    }
  }
  const deck = (y: number, half: number, hole: number, high: number) => {
    site.out.colour = iron(y);
    const band = half - hole;
    for (const [a, b, w, d] of [[0, -(half + hole) / 2, 2 * half, band], [0, (half + hole) / 2, 2 * half, band], [-(half + hole) / 2, 0, band, 2 * hole], [(half + hole) / 2, 0, band, 2 * hole]]) site.box(a, b, w, d, y - 1.2, y + 1.2);
    // 縁の手すりと、内側の部屋
    for (const [a, b, w, d] of [[0, -half, 2 * half, 0.4], [0, half, 2 * half, 0.4], [-half, 0, 0.4, 2 * half], [half, 0, 0.4, 2 * half]]) site.box(a, b, w, d, y, y + high);
  };
  deck(57.6, 35.3, 14, 3.4);
  deck(115.7, 20.2, 6, 3.4);
  site.out.colour = [104, 84, 64];
  for (const [a, b] of [[-23, 0], [23, 0], [0, 25]]) site.box(a, b, a ? 8 : 22, a ? 22 : 8, 58, 62.5);
  site.box(0, 0, 18, 18, 116, 120.5);
  site.out.colour = iron(276);
  site.lathe([[270, 6.6], [276, 11.4], [279, 11.4], [279, 9]], 4, 0, 0);
  site.out.colour = [120, 104, 84];
  site.box(0, 0, 11, 11, 279, 283.5);
  site.box(0, 0, 7.5, 7.5, 283.5, 290);
  site.out.colour = iron(300);
  site.lathe([[290, 4], [294, 3.6], [298, 2], [300, 1.6]], 8);
  site.truss([300, 304, 308, 312], () => [0, 0], () => 1, 0.4, 0.25, iron);
  site.lathe([[312, 0.7], [322, 0.5], [330, 0.2]], 6);
  return site.done();
}

// 自由の女神: 台座の下からトーチの先まで93m、像だけでは46m。星形の砦の跡に建つ
function liberty(ground: number): Model {
  const site = new Site(-4609.5, 5634.1, ground, (57 * Math.PI) / 180); // a の正の向きが、像の正面
  site.out.colour = [170, 160, 142];
  // 11の角がある星形の砦
  const star = (t: number) => 1 - 0.34 * Math.abs((((t / (2 * Math.PI)) * 11) % 1) * 2 - 1);
  site.lathe([[-2, 50], [9.5, 49.6], [9.5, 48.4], [8.6, 48.4], [8.6, 20]], 66, 0, 0, (t) => star(t));
  site.out.colour = [186, 176, 158];
  const block = (w: number, a: number, b: number) => site.box(0, 0, w, w, a, b);
  block(40, 8, 12.5);
  block(29, 12.5, 16);
  block(20, 16, 19.8);
  site.out.colour = [198, 188, 170];
  site.lathe([[19.8, 13.8], [22, 13.2], [22, 12], [40, 10.4], [40, 11.8], [42.5, 11.8], [42.5, 10], [47, 9.4], [47, 0]], 4, 0, 0);
  // 各面に開いた柱廊
  site.out.colour = [92, 88, 80];
  for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) site.box(a * 7.75, b * 7.75, a ? 0.6 : 7, a ? 7 : 0.6, 27, 37.5);
  // 像。緑青の色。衣のひだを、半径のむらで表す
  site.out.colour = [118, 168, 146];
  const fold = (t: number, y: number) => (1 + 0.09 * Math.sin(11 * t + 0.12 * y) + 0.05 * Math.sin(17 * t - 0.2 * y)) * (1 - 0.12 * Math.cos(2 * t));
  site.lathe([[47, 5.6], [49, 5.3], [56, 4.7], [62, 4.4], [66, 4], [69, 4.2], [73, 4.4], [75.5, 3.9], [77.2, 1.5]], 28, 0, 0, fold);
  site.lathe([[76.6, 1.35], [78.4, 1.4], [79.2, 1.9], [81, 2.15], [82.8, 2.05], [84, 1.3], [84.4, 0]], 14, 0.4);
  // 冠と、7本の光の筋
  site.lathe([[82, 2.5], [83.1, 2.7]], 14, 0.3);
  for (let i = 0; i < 7; i++) {
    const t = ((i - 3) / 3) * 1.35;
    site.beam([0.5 + 0.6 * Math.cos(t), 83 + 1.6 * Math.cos(t), 2.2 * Math.sin(t)], [0.9 + 1.4 * Math.cos(t), 83.4 + 4.4 * Math.cos(t), 5.2 * Math.sin(t)], 0.36);
  }
  // 掲げた右腕とトーチ
  site.beam([0, 74.5, 3], [0.6, 80.5, 5.2], 2.3);
  site.beam([0.6, 80.2, 5.2], [1, 88, 5.4], 1.6);
  site.lathe([[86.8, 0.5], [88, 1], [88.6, 1.7], [89.4, 1.7], [89.4, 0.8]], 10, 1, 5.4);
  site.out.colour = [230, 188, 92];
  site.lathe([[89.4, 0.9], [90.6, 1.15], [92, 0.7], [93, 0]], 10, 1, 5.4);
  // 左腕に抱えた銘板
  site.out.colour = [112, 160, 140];
  site.beam([0, 73, -3.4], [2.6, 68.5, -4.4], 2);
  site.beam([3.2, 66.5, -4.6], [3.4, 73.5, -4.2], 1.6);
  return site.done();
}

// 塔ごとの、位置・足もとの広がり・高さ(足もとから)に応じた太さ
export const TOWERS: Record<CityName, { x: number; z: number; reach: number; wide: (up: number) => number; build: (ground: number) => Model }[]> = {
  tokyo: [{ x: -911, z: 766.5, reach: 48, wide: (up) => (up > 333 ? 0 : up > 140 && up < 157 ? 19 : 46 * Math.exp(-up / 95)), build: tokyoTower }, { x: 4996.4, z: -4943.8, reach: 36, wide: (up) => (up > 634 ? 0 : up > 497 ? 4 : up > 316 && up < 354 ? 18 : up > 430 ? 13.5 : Math.max(11, 34 - 0.13 * up)), build: skytree }],
  newyork: [{ x: -4609.5, z: 5634.1, reach: 50, wide: (up) => (up > 93 ? 0 : up > 47 ? 8 : up > 20 ? 14 : 22), build: liberty }],
  paris: [{ x: -1504.4, z: 415.6, reach: 62, wide: (up) => (up > 330 ? 0 : 66 * Math.exp(-up / 95)), build: eiffelTower }],
};
