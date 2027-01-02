import { MOONS, PLANETS } from './sky/bodies';
import type { BodyKind } from './sky/bodies';
import type { Spot, Views } from './world/charted';

// ============================================================
// 見ている景色を表すリンク(FR-75)。アドレスの # から後ろに入れるので、サーバーには送られない
//   #orbit=mars&at=緯度,経度,高さ(km)&look=向き,上下&map=height&show=names,grid&date=…&line=緯度,経度,緯度,経度&site=olympus
//   show に inside があれば、cut=緯度,経度 は、内部を見せるために取り除いた所の真ん中。sight=… は、案内を出す見どころ
//   #land=jezero&at=緯度,経度,標高(m)&look=…   緯度と経度のない地表では、at は 東,南,標高(m)
//  - 緯度と経度で書くので、降りる場所のデータを作り直しても、同じ所を指す
// ============================================================

export interface Link {
  orbit: BodyKind | null; // 宇宙にいるとき、近くの天体
  land: string | null;    // 降りているとき、地表の名前
  at: readonly [number, number, number];
  look: readonly [heading: number, tilt: number]; // 北から東へ回る角度と、水平から上への角度(度)
  date: number;
  layer?: string;
  views?: readonly (keyof Views)[]; // 景色に重ねているもの。地図も星空もない所では省く
  line?: readonly [Spot, Spot] | null; // 測った線
  site?: string; // 宇宙で、降りる場所として選んでいる所
  cut?: Spot | null; // 内部を見せるために取り除いた所の、真ん中
  sight?: string; // 案内を出している見どころ(FR-86)
}

const fixed = (values: readonly number[], digits: number) => values.map((value) => Number(value.toFixed(digits))).join(',');

export function encode({ orbit, land, at: [a, b, high], look: [heading, tilt], date, layer, views, line, site, cut, sight }: Link): string {
  const parts = [
    orbit ? `orbit=${orbit}` : `land=${land}`,
    `at=${fixed([a, b], 6)},${fixed([high], orbit && high < 1000 ? 3 : 1)}`,
    `look=${fixed([Number(heading.toFixed(2)) % 360, tilt], 2)}`,
    `date=${new Date(date).toISOString().replace(/\.\d+/, '')}`,
    ...(layer ? [`map=${layer}`] : []),
    ...(views ? [`show=${views.join(',')}`] : []),
    ...(line ? [`line=${fixed(line.flatMap(({ lat, lon }) => [lat, lon]), 5)}`] : []),
    ...(site ? [`site=${site}`] : []),
    ...(cut ? [`cut=${fixed([cut.lat, cut.lon], 2)}`] : []),
    ...(sight ? [`sight=${sight}`] : []),
  ];
  return `#${parts.join('&')}`;
}

export const LINKED = ['names', 'grid', 'plain', 'figures', 'circles', 'inside', 'field', 'craft'] as const; // リンクに入れる、景色に重ねるもの

// 読めない所があれば null
export function decode(hash: string): Link | null {
  const parts = new URLSearchParams(hash.replace(/^#/, ''));
  const numbers = (name: string, count: number): number[] | null => {
    const values = (parts.get(name) ?? '').split(',').map((text) => (text.trim() ? Number(text) : NaN));
    return values.length === count && values.every((value) => Number.isFinite(value) && Math.abs(value) < 1e9) ? values : null;
  };
  const words = (name: string) => /^[a-z0-9]+$/i.exec(parts.get(name) ?? '')?.[0];
  const orbit = [...PLANETS, ...MOONS].find((kind) => kind === parts.get('orbit')) ?? null;
  const land = words('land') ?? null;
  const at = numbers('at', 3);
  const look = numbers('look', 2);
  if ((!orbit && !land) || !at || !look) return null;
  const date = Date.parse(parts.get('date') ?? '');
  const line = numbers('line', 4);
  const cut = numbers('cut', 2);
  const real = (lat: number, lon: number): Spot => ({ lat: Math.min(90, Math.max(-90, lat)), lon: ((((lon + 180) % 360) + 360) % 360) - 180 });
  return {
    orbit, land,
    at: at as [number, number, number],
    look: look as [number, number],
    date: Number.isFinite(date) ? date : Date.now(),
    layer: words('map'),
    ...(parts.has('show') ? { views: LINKED.filter((view) => parts.get('show')!.split(',').includes(view)) } : {}),
    line: line && [real(line[0], line[1]), real(line[2], line[3])],
    site: words('site'),
    cut: cut && real(cut[0], cut[1]),
    sight: words('sight'),
  };
}
