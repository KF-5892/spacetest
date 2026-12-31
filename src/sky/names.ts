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
}

// 種類の記号と、日本語での説明
const TYPES: Record<string, string> = {
  AA: 'クレーター', AL: '明暗の模様', CA: 'クレーターの列', CB: 'くぼ地', CH: 'カオス地形', CM: '峡谷', CO: '丘', CR: 'コロナ(円い地形)',
  DO: '尾根', FA: '明るい斑点', FL: '溶岩流', FO: '細長い溝', FR: '平たい円い丘', LA: '地すべり', LB: '迷路状の谷', LC: '小さな海', LI: '線状の模様',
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
      .then((rows: [string, number, number, number, string, string?][]) =>
        rows.map(([name, lat, lon, size, code, japanese]) => ({
          name, title: japanese ?? name, lat, lon, size, type: TYPES[code] ?? '', famous: japanese !== undefined,
        })));
    places.catch(() => loaded.delete(kind)); // 次に必要になったときに、取り直す
    loaded.set(kind, places);
  }
  return places;
}

// 2地点の間の角度(度)
export function apart(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const [p, q, l] = [a.lat, b.lat, a.lon - b.lon].map((degrees) => (degrees * Math.PI) / 180);
  const h = Math.sin((p - q) / 2) ** 2 + Math.cos(p) * Math.cos(q) * Math.sin(l / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(h))) * 180) / Math.PI;
}

// その地点を含む、いちばん小さな地形と、それを囲む、日本語の名前がよく使われている地形(オリンポス山の中の Hera Patera など)。
// 形のデータはないので、中心からの距離で当てる。細長い谷や山脈は、長さが大きさになっているので、中心の近くだけにする
const LONG = new Set(['峡谷', '尾根', '細長い溝', '迷路状の谷', '線状の模様', '細い溝', '断崖', '崖', '蛇行した帯', '並んだ溝', '谷', 'クレーターの列', '溶岩流']);
export function placeAt(places: readonly Place[], at: { lat: number; lon: number }, radiusKm: number): { place: Place; around: Place | null } | null {
  const degree = (Math.PI / 180) * radiusKm;
  let best: Place | null = null;
  let known: Place | null = null;
  for (const place of places) { // 大きい順に並んでいる
    if (Math.abs(place.lat - at.lat) * degree > place.size) continue;
    const away = apart(place, at) * degree;
    if (away >= Math.max(0.5 * place.size * (LONG.has(place.type) ? 0.35 : 1), 4)) continue;
    best = place;
    if (place.famous) known = place;
  }
  return best && { place: best, around: known === best ? null : known };
}
