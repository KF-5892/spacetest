import type { Spot } from '../world/charted';
import type { BodyKind } from './bodies';

// 国際天文学連合(IAU)が決めた、地形の名前。データは tools/planets/names.py が作る

export interface Place {
  name: string;   // 正式な名前
  title: string;  // 画面に出す名前
  lat: number;
  lon: number;    // 東経(-180〜180)
  size: number;   // さしわたし(km)
  type: string;   // 地形の種類
  famous: boolean; // 日本語の名前がよく使われているか
  box: Box | null; // 地形の範囲。円とみなすものにはない
}

type Box = [south: number, north: number, west: number, east: number];

// ある地点の地名
export interface Named {
  place: Place;
  around: Place | null; // それを囲む、日本語の名前がよく使われている地形
  near: boolean;        // 細長い地形で、その中なのか、そばなのかが分からない
}

// 種類の記号と、日本語での説明
const TYPES: Record<string, string> = {
  AA: 'クレーター', AL: '明暗の模様', CA: 'クレーターの列', CB: 'くぼ地', CH: 'カオス地形', CM: '峡谷', CO: '丘', CR: 'コロナ(円い地形)',
  DO: '尾根', FA: '明るい斑点', FL: '溶岩流', LF: '(飛行士の命名)', FO: '細長い溝', FR: '平たい円い丘', LA: '地すべり', LB: '迷路状の谷', LC: '小さな海', LI: '線状の模様',
  LN: '舌状の地形', MA: '暗い斑点', ME: '海', MN: '台地', MO: '山', OC: '大洋', PA: '沼', PE: '火口状の地形', PL: '平原', PM: '高原',
  PR: '岬', RE: '地域', RI: '細い溝', RU: '断崖', SC: '崖', SE: '蛇行した帯', SI: '入江', ST: '着陸地点', SU: '並んだ溝', TA: '大陸',
  TE: 'テセラ(古い高地)', TH: '小さな山', UN: '砂丘', VA: '谷', VS: '大平原',
};

const NAMED: readonly BodyKind[] = ['mercury', 'venus', 'moon', 'mars'];
const loaded = new Map<BodyKind, Promise<Place[]>>();

export function placesOf(kind: BodyKind): Promise<Place[]> {
  if (!NAMED.includes(kind)) return Promise.resolve([]);
  let places = loaded.get(kind);
  if (!places) {
    places = fetch(`${import.meta.env.BASE_URL}planets/${kind}-names.json`)
      .then((reply) => (reply.ok ? reply.json() : Promise.reject(new Error(`${kind}-names: ${reply.status}`))))
      .then((rows: [string, number, number, number, string, (string | null)?, Box?][]) =>
        rows.map(([name, lat, lon, size, code, japanese, box]) => ({
          name, title: japanese ?? name, lat, lon, size, type: TYPES[code] ?? '', famous: !!japanese, box: box ?? null,
        })));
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

// 輪郭がひと続きの円に近くない地形。大きさは、いちばん長い所の長さになっている
const LONG = new Set(['峡谷', '尾根', '細長い溝', '迷路状の谷', '線状の模様', '細い溝', '断崖', '崖', '蛇行した帯', '並んだ溝', '谷', 'クレーターの列', '溶岩流']);
const thin = ({ name, type }: Place) => LONG.has(type) || name.startsWith('Montes ') || name.endsWith(' Montes');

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
  if (Math.abs(place.lat - at.lat) * degree > Math.max(place.size, least)) return false;
  return apart(place, at) * degree < Math.max(place.box ? 0 : 0.5 * place.size * (thin(place) ? 0.35 : 1), least);
}

// その地点を含む、いちばん小さな地形(オリンポス山の中の Hera Patera など)。小さな地形には、least(km)まで近づけば当たる。それよりずっと小さいものは、見えないので選ばない
export function placeAt(places: readonly Place[], at: Spot, radiusKm: number, least: number): Named | null {
  const degree = (Math.PI / 180) * radiusKm;
  let best: Place | null = null;
  let known: Place | null = null;
  for (const place of places) { // 大きい順に並んでいる
    if ((place.size < 0.2 * least && !place.famous) || !covers(place, at, degree, least)) continue;
    best = place;
    if (place.famous) known = place;
  }
  return best && { place: best, around: known === best ? null : known, near: thin(best) };
}
