import type { Spot } from '../world/charted';
import { BODIES, MOONS } from './bodies';
import type { BodyKind } from './bodies';

// 国際天文学連合(IAU)が決めた、地形の名前。データは tools/planets/names.py が作る

export interface Place {
  name: string;   // 正式な名前
  title: string;  // 画面に出す名前
  lat: number;
  lon: number;    // 東経(-180〜180)
  size: number;   // さしわたし(km)。値が登録されていなければ0
  reach: number;  // 名前を出すときなどに使う、およそのさしわたし(km)。大きさの値があれば、それと同じ
  long: boolean;  // 細長くて、輪郭がひと続きの円に近くないか。大きさは、いちばん長い所の長さになっている
  type: string;   // 地形の種類
  famous: boolean; // 日本語の名前がよく使われているか
  box: Box | null; // 地形の範囲。円とみなすものにはない
}

type Box = [south: number, north: number, west: number, east: number];

// ある地点の地名
export interface Named {
  place: Place;
  around: Place | null; // それを囲む、日本語の名前がよく使われている地形
  near: boolean;        // 細長いか、大きさが分からない地形で、その中なのか、そばなのかが分からない
}

// 種類の記号と、日本語での説明
const TYPES: Record<string, string> = {
  AA: 'クレーター', AL: '明暗の模様', CA: 'クレーターの列', CB: 'くぼ地', CH: 'カオス地形', CM: '峡谷', CO: '丘', CR: 'コロナ(円い地形)',
  DO: '尾根', FA: '明るい斑点', FL: '溶岩流', LF: '(飛行士の命名)', FO: '細長い溝', FR: '平たい円い丘', LA: '地すべり', LB: '迷路状の谷', LC: '小さな海', LI: '線状の模様',
  LN: '舌状の地形', MA: '暗い斑点', ME: '海', MN: '台地', MO: '山', OC: '大洋', PA: '沼', PE: '火口状の地形', PL: '平原', PM: '高原',
  PR: '岬', RE: '地域', RI: '細い溝', RU: '断崖', SC: '崖', SE: '蛇行した帯', SI: '入江', ST: '着陸地点', SU: '並んだ溝', TA: '大陸',
  TE: 'テセラ(古い高地)', TH: '小さな山', UN: '砂丘', VA: '谷', VS: '大平原',
  AR: '弧状の地形', ER: '噴火の中心', FE: '波形の低い尾根', FM: '川のような溝', FT: '海峡', IN: '島', LG: '多重の輪の地形', LU: '干上がった湖のような低地', PU: '噴煙', VI: '筋模様',
};
const TITAN: typeof TYPES = { LC: '湖', FL: '流れの跡' }; // タイタンでは、ほかの天体と違う物を指す

const LONG = new Set(['CA', 'CM', 'DO', 'FE', 'FL', 'FM', 'FO', 'LB', 'LI', 'RI', 'RU', 'SC', 'SE', 'SU', 'VA', 'VI']); // 輪郭がひと続きの円に近くない種類
// 大きさの値がない地形の、およそのさしわたし。天体の半径に対する割合で、地図と見比べて決めた
const ROUGH: Record<string, number> = { AL: 0.6, RE: 0.6, PL: 0.25, PM: 0.25, CA: 0.2, DO: 0.2, FO: 0.2, SU: 0.2, AA: 0.05 };
const ROUGHLY = 0.1;

const NAMED: readonly BodyKind[] = ['mercury', 'venus', 'mars', ...MOONS];
const loaded = new Map<BodyKind, Promise<Place[]>>();

export function placesOf(kind: BodyKind): Promise<Place[]> {
  if (!NAMED.includes(kind)) return Promise.resolve([]);
  let places = loaded.get(kind);
  if (!places) {
    places = fetch(`${import.meta.env.BASE_URL}planets/${kind}-names.json`)
      .then((reply) => (reply.ok ? reply.json() : Promise.reject(new Error(`${kind}-names: ${reply.status}`))))
      .then((rows: [string, number, number, number, string, (string | null)?, Box?][]) =>
        rows.map(([name, lat, lon, size, code, japanese, box]) => ({
          name, title: japanese ?? name, lat, lon, size, reach: size || (ROUGH[code] ?? ROUGHLY) * BODIES[kind].mean,
          long: LONG.has(code) || name.startsWith('Montes ') || name.endsWith(' Montes'),
          type: (kind === 'titan' && TITAN[code]) || TYPES[code] || '', famous: !!japanese, box: box ?? null,
        })).sort((a, b) => b.reach - a.reach));
    places.catch(() => loaded.delete(kind)); // 次に必要になったときに、取り直す
    loaded.set(kind, places);
  }
  return places;
}

// 2地点の間の角度(度)
export function apart(a: Spot, b: Spot): number {
  const [p, q, l] = [a.lat, b.lat, a.lon - b.lon].map((degrees) => (degrees * Math.PI) / 180);
  const h = Math.sin((p - q) / 2) ** 2 + Math.cos(p) * Math.cos(q) * Math.sin(l / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(h))) * 180) / Math.PI;
}

// 輪郭のデータはないので、範囲があれば、それに収まる楕円、なければ円とみなす。細長いものの円は、中心の近くだけにする
function covers(place: Place, at: Spot, degree: number, least: number): boolean {
  if (place.box) {
    const [south, north, west, east] = place.box;
    const y = (2 * at.lat - south - north) / (north - south);
    if (Math.abs(y) < 1) {
      const turn = at.lon - (west + east) / 2;
      const x = (2 * (turn - 360 * Math.round(turn / 360))) / (east - west);
      if (x * x + y * y < 1) return true;
    }
  }
  if (Math.abs(place.lat - at.lat) * degree > Math.max(place.reach, least)) return false;
  return apart(place, at) * degree < Math.max(place.box ? 0 : 0.5 * place.reach * (place.long ? 0.35 : 1), least);
}

// その地点を含む、いちばん小さな地形(オリンポス山の中の Hera Patera など)。小さな地形には、least(km)まで近づけば当たる。それよりずっと小さいものは、見えないので選ばない
export function placeAt(places: readonly Place[], at: Spot, radiusKm: number, least: number): Named | null {
  const degree = (Math.PI / 180) * radiusKm;
  let best: Place | null = null;
  let known: Place | null = null;
  for (const place of places) { // 大きい順に並んでいる
    if ((place.reach < 0.2 * least && !place.famous) || !covers(place, at, degree, least)) continue;
    best = place;
    if (place.famous) known = place;
  }
  return best && { place: best, around: known === best ? null : known, near: best.long || !best.size };
}
