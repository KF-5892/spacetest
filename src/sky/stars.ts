import * as THREE from 'three';
import { equatorial, toEquatorial } from './orbits';

// ============================================================
// 実際の星と星座(FR-77)。データの作り方と中身は tools/sky/sky.py
//  - 向きは、惑星の位置(orbits.ts)と同じ、J2000 の黄道の座標で表す。星の位置は2000年のもの
//  - 星座の境界は、1875年の赤道と春分点で決められているので、そこへ直してから調べる
// ============================================================

export interface Constellation {
  id: string;     // 略号
  latin: string;
  name: string;   // 「オリオン座」
  spots: THREE.Vector3[]; // 名前を置く向き。へび座だけは2つに分かれている
  chains: Star[][];       // 線でつなぐ星
}

export interface Star {
  id: number;      // 輝星カタログの番号(HR)
  way: THREE.Vector3;
  mark: string;    // 符号。ギリシャ文字か、番号(フラムスティード番号)。なければ空
  home: Constellation;
  ra: number;      // 度
  dec: number;
  magnitude: number;
  tint: number | null; // 色の目安(B−V)。小さいほど青い
  type: string;    // スペクトル型
  parallax: number; // 視差とその誤差(ミリ秒角)。使える値がなければ0
  error: number;
  name: string;    // 固有名。なければ空
  kana: string;
  count: number;   // 肉眼では1つに見えるので重ねた、星の数
  fickle: boolean; // 明るさが大きく変わる
}

const DEG = Math.PI / 180;
const NEARLY = 0.1;  // 照準の近くの星を選ぶとき、1等明るい星を、照準の範囲のこの割合だけ近くにあるとみなす
const BORDER = 2;    // 星座の境界は、曲がって見えるように、この角度(度)ごとに区切って線にする

// J2000 から B1875 への、赤道と春分点の動き(IAU 1976)
const SINCE = (2405889.25855 - 2451545) / 36525;
const arc = (a: number, b: number, c: number) => ((a + (b + c * SINCE) * SINCE) * SINCE * DEG) / 3600;
const TO_1875 = new THREE.Matrix4().makeRotationZ(arc(2306.2181, 1.09468, 0.018203))
  .multiply(new THREE.Matrix4().makeRotationY(-arc(2004.3109, -0.42665, -0.041833)))
  .multiply(new THREE.Matrix4().makeRotationZ(arc(2306.2181, 0.30188, 0.017998)));
const FROM_1875 = TO_1875.clone().invert();

const plain = (ra: number, dec: number, out: THREE.Vector3) => out.set(Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec));

export class Sky {
  readonly constellations: Constellation[];
  readonly stars: Star[];
  private readonly byId: Map<string, Constellation>;
  private readonly ways: Float32Array;
  private readonly borders: [from: number, to: number, south: number, home: Constellation][];
  private readonly rings: Map<string, string>;
  private readonly tmp = new THREE.Vector3();

  constructor(data: Record<'stars' | 'constellations' | 'lines' | 'borders' | 'rings', string>) {
    const rows = (text: string, mark = '|') => text.split('\n').map((row) => row.split(mark));
    this.constellations = rows(data.constellations).map(([id, latin, name, spots]) => ({
      id, latin, name: `${name}座`, chains: [],
      spots: spots.split(';').map((spot) => equatorial(...(spot.split(',').map((v) => Number(v) * DEG) as [number, number]), new THREE.Vector3())),
    }));
    this.byId = new Map(this.constellations.map((constellation) => [constellation.id, constellation]));
    this.stars = rows(data.stars).map(([id, mark, home, ra, dec, v, tint, type, parallax, error, name, kana, flag]) => {
      const at = [Number(ra) / 2400, Number(dec) / 3600];
      return {
        id: Number(id), way: equatorial(at[0] * DEG, at[1] * DEG, new THREE.Vector3()), mark, home: this.byId.get(home)!, ra: at[0], dec: at[1],
        magnitude: Number(v) / 100, tint: tint ? Number(tint) / 100 : null, type, parallax: Number(parallax) / 10, error: Number(error) / 10,
        name, kana, count: Number(flag) || 1, fickle: flag === 'v',
      };
    });
    this.ways = Float32Array.from(this.stars.flatMap(({ way }) => way.toArray()));
    const numbers = new Map(this.stars.map((star) => [star.id, star]));
    for (const [id, chains] of rows(data.lines)) {
      this.byId.get(id)!.chains = chains.split(';').map((chain) => chain.split('-').map((hr) => numbers.get(Number(hr))!));
    }
    this.borders = rows(data.borders, ' ').map(([from, to, south, home]) => [Number(from) * 15 * DEG, Number(to) * 15 * DEG, Number(south) * DEG, this.byId.get(home)!]);
    this.rings = new Map(rows(data.rings).map(([id, ring]) => [id, ring]));
  }

  // その向きにある星座
  at(way: THREE.Vector3): Constellation {
    const { x, y, z } = plain(...toEquatorial(way), this.tmp).applyMatrix4(TO_1875);
    const [ra, dec] = [(Math.atan2(y, x) + 2 * Math.PI) % (2 * Math.PI), Math.asin(THREE.MathUtils.clamp(z, -1, 1))];
    return this.borders.find(([from, to, south]) => dec >= south && ra >= from && ra < to)?.[3] ?? this.byId.get('Oct')!;
  }

  // その向きから reach(ラジアン)の範囲で、いちばん近い星。明るい星ほど選ばれやすい
  near(way: THREE.Vector3, reach: number): Star | null {
    const { ways, stars } = this;
    const least = Math.cos(reach);
    let [best, found]: [number, Star | null] = [Infinity, null];
    for (let i = 0; i < stars.length; i++) {
      const along = ways[3 * i] * way.x + ways[3 * i + 1] * way.y + ways[3 * i + 2] * way.z;
      if (along < least) continue;
      const score = stars[i].way.distanceTo(way) / reach + NEARLY * stars[i].magnitude;
      if (score < best) [best, found] = [score, stars[i]];
    }
    return found;
  }

  // 星座の境界。短い線の、両端の向き
  border({ id }: Constellation): [THREE.Vector3, THREE.Vector3][] {
    const back = (hour: number, degree: number) => {
      const { x, y, z } = plain(hour * 15 * DEG, degree * DEG, this.tmp).applyMatrix4(FROM_1875);
      return equatorial(Math.atan2(y, x), Math.asin(z), new THREE.Vector3());
    };
    return this.rings.get(id)!.split('/').flatMap((ring) => {
      const corners = ring.split(' ').map((corner) => corner.split(',').map(Number));
      return corners.flatMap(([hour, degree], i) => {
        const [nextHour, nextDegree] = corners[(i + 1) % corners.length];
        const far = Math.abs(nextDegree - degree) + Math.abs(nextHour - hour) * 15 * Math.cos(degree * DEG);
        if ((nextHour - hour) % 24 === 0 && nextDegree === degree) return []; // 0時と24時は同じ所
        const parts = Math.max(1, Math.ceil(far / BORDER));
        const points = Array.from({ length: parts + 1 }, (_, n) => back(hour + ((nextHour - hour) * n) / parts, degree + ((nextDegree - degree) * n) / parts));
        return points.slice(1).map((point, n): [THREE.Vector3, THREE.Vector3] => [points[n], point]);
      });
    });
  }
}

let loading: Promise<Sky> | null = null;
export function loadSky(): Promise<Sky> {
  loading ??= fetch(`${import.meta.env.BASE_URL}sky/sky.json`)
    .then((reply) => (reply.ok ? reply.json() : Promise.reject(new Error(`sky.json: ${reply.status}`))))
    .then((data) => new Sky(data))
    .catch((error) => {
      loading = null; // 次に使うときに、もう一度取り寄せる
      throw error;
    });
  return loading;
}

// ---- 読み方 ----

const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹';

// 「オリオン座α星」「はくちょう座61番星」
export function designation({ id, mark, home }: Star): string {
  if (!mark) return `HR ${id}`;
  return /^\d/.test(mark) ? `${home.name}${mark}番星` : `${home.name}${mark.replace(/\d/g, (digit) => RAISED[Number(digit)])}星`;
}

export function starName(star: Star): string {
  return star.kana || designation(star);
}

// 地球からの距離。誤差が2割までなら値を、5割までなら幅を示す。それより悪ければ null
const LIGHT_YEARS = 3261.56; // 視差が1ミリ秒角の星までの距離(光年)
export function farText({ parallax, error }: Star): string | null {
  if (!error || error > 0.5 * parallax) return null;
  const round = (x: number) => {
    const two = Number(x.toPrecision(2));
    return two.toLocaleString('ja-JP');
  };
  if (error <= 0.2 * parallax) return `約${round(LIGHT_YEARS / parallax)}光年`;
  return `${round(LIGHT_YEARS / (parallax + error))}〜${round(LIGHT_YEARS / (parallax - error))}光年`;
}

export function magnitudeText(magnitude: number): string {
  return `${magnitude < -0.05 ? '−' : ''}${Math.abs(magnitude).toFixed(1)}等`;
}

// 「6時45.1分 −16°43′」
export function equatorialText(way: THREE.Vector3): string {
  const [ra, dec] = toEquatorial(way).map((v) => v / DEG);
  const minutes = Math.round(ra * 40) % 14400; // 0.1分の単位
  const arcs = Math.round(Math.abs(dec) * 60);
  return `${Math.floor(minutes / 600)}時${((minutes % 600) / 10).toFixed(1)}分 ${dec < 0 ? '−' : '+'}${Math.floor(arcs / 60)}°${String(arcs % 60).padStart(2, '0')}′`;
}
