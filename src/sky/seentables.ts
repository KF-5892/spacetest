import { LIGHT_AU } from './almanac';
import { BODIES } from './bodies';
import { toCsv } from './csv';
import { Sweep, localOf, noonOf } from './nights';
import { FIRST_DATE, LAST_DATE, toEquatorial } from './orbits';
import { DAY, SEEN, apartOf, apparent, brightOf, earthAt, eventsOf, isInner, lapOf, leadOf, litOf, meetingsOf, sizeOf, stationsOf } from './seen';
import type { Happening, Place, Planet, Seen, SkyEvent } from './seen';
import type { Sky } from './stars';

// 地球から見た惑星(FR-88)の、節目の一覧と、表計算ソフトで開ける表

// 節目の意味。合・衝・留・最大離角の決め方は、国立天文台の暦と同じ
export const MEANINGS: readonly (readonly [words: string, meaning: string])[] = [
  ['順行・逆行', '星空の中を、東へ動くのが順行、西へ動くのが逆行。ふだんは順行です。'],
  ['留', '順行と逆行が入れ替わって、止まったように見えるとき(赤経の動く向きが変わる)。'],
  ['衝', '地球から見て、太陽の反対側に来るとき(太陽との黄経の差が180°)。一晩中見え、いちばん近くて明るいころです。火星より外側の惑星だけに起こります。'],
  ['合', '太陽と同じ方向に来るとき(黄経の差が0°)。その前後は、見えません。水星と金星では、地球と太陽の間に来る内合と、太陽の向こう側に来る外合があります。'],
  ['最大離角', '水星と金星が、太陽からいちばん離れて見えるとき。東方なら夕方の西の空、西方なら明け方の東の空で、見つけやすくなります。'],
  ['矩', '太陽から90°離れるとき(黄経の差)。火星が、いちばん欠けて見えるころです。'],
  ['日面通過', '内合のときに、太陽の前を横切ること。軌道が傾いているので、めったに起こりません。'],
];

const stamp = (zone: string, date: number) => new Date(localOf(zone, date)).toISOString().slice(0, 16).replace('T', ' ');
const clock = (zone: string, date: number | null) => (date === null ? '' : stamp(zone, date + 30000).slice(11));

// 「留(逆行へ)」「西方最大離角 47.0°」。日面通過には、始まりと終わりの時刻も書く
export function happeningText({ name, value, other, back, span }: SkyEvent, { zone }: Place): string {
  if (span) return `${name}(${span.map((date) => clock(zone, date)).join('〜')})`;
  if (name === '留') return `留(${back ? '逆行へ' : '順行へ'})`;
  if (name === '並ぶ') return `${BODIES[other!].name}と並ぶ(${value!.toFixed(1)}°)`;
  if (name === '最大光度') return '最も明るいころ';
  if (name === '最接近') return `最も近い(${value!.toFixed(3)}天文単位)`;
  return name.endsWith('最大離角') ? `${name} ${value!.toFixed(1)}°` : name;
}
// 明るさの山はなだらかで、何日にするかは、明るさの式によって数日違う
export const isVague = (name: Happening): boolean => name === '最大光度';

// ---- 逆行 --------------------------------------------------------------------

export interface Retro {
  from: number;
  to: number;
  middle: number | null; // 衝か内合
  wide: number;          // 2つの留の間の角度(度)
}
const LONGEST = 170; // 逆行の、いちばん長い惑星での日数より、少し長い

// date に逆行していれば、その逆行。していなければ、次の逆行
export function retroOf(kind: Planet, date: number): Retro | null {
  const turns = stationsOf(kind, date - LONGEST * DAY, date + (1.3 * lapOf(kind) + LONGEST) * DAY);
  const end = turns.findIndex((turn) => !turn.back && turn.date > date);
  if (end < 1) return null;
  const [from, to] = [turns[end - 1].date, turns[end].date];
  const middle = meetingsOf(kind, isInner(kind) ? 0 : 180, from, to).find((at) => !isInner(kind) || apparent(kind, at).far < 1) ?? null;
  return { from, to, middle, wide: (apparent(kind, from).way.angleTo(apparent(kind, to).way) * 180) / Math.PI };
}

// ---- 一覧 --------------------------------------------------------------------

const kept = new Map<string, SkyEvent[]>();
const SPAN = 100 * DAY;
// 100日ごとに区切って求め、とっておく
function pieceOf(kind: Seen, n: number): SkyEvent[] {
  const key = `${kind} ${n}`;
  let piece = kept.get(key);
  if (!piece) kept.set(key, (piece = eventsOf(kind, n * SPAN, (n + 1) * SPAN)));
  return piece;
}

// date の前の before 個と、後の after 個。far は、後を探す長さ(日)
export function around(kinds: readonly Seen[], date: number, before: number, after: number, far: number): SkyEvent[] {
  const n = Math.floor(date / SPAN);
  const gather = (from: number, to: number) => kinds.flatMap((kind) => Array.from({ length: to - from + 1 }, (_, i) => pieceOf(kind, from + i)).flat())
    .filter((event) => event.date >= FIRST_DATE && event.date <= LAST_DATE + DAY && !(event.name === '並ぶ' && kinds.length > 1 && SEEN.indexOf(event.kind) > SEEN.indexOf(event.other!))).sort((a, b) => a.date - b.date);
  let next: SkyEvent[] = [];
  for (let m = n; next.length < after && (m - n) * SPAN < far * DAY; m++) next = [...next, ...gather(m, m).filter((event) => event.date > date)];
  let last: SkyEvent[] = [];
  for (let m = n; last.length < before && (n - m) * SPAN < far * DAY; m--) last = [...gather(m, m).filter((event) => event.date <= date), ...last];
  return [...(before ? last.slice(-before) : []), ...next.slice(0, after)];
}

// ---- 表 ----------------------------------------------------------------------

// その年の、全部の天体の節目
export function happeningsCsv(year: number, place: Place): string {
  const [from, to] = [Date.UTC(year, 0, 1), Date.UTC(year + 1, 0, 1)];
  const found = SEEN.flatMap((kind) => eventsOf(kind, from, to)).filter((event) => event.name !== '並ぶ' || SEEN.indexOf(event.kind) < SEEN.indexOf(event.other!)).sort((a, b) => a.date - b.date);
  return toCsv([
    ['日時(世界時)', `日時(${place.name}の時刻)`, '天体', '節目', '太陽との間の角度(度)', '見かけの直径(秒角)', '光っている割合', '明るさ(等級)', '地球からの距離(天文単位)'],
    ...found.map((event) => {
      const { kind, date, name } = event;
      const { far } = apparent(kind, date);
      const show = (zone: string) => (isVague(name) ? `${stamp(zone, date).slice(0, 10)} ごろ` : stamp(zone, date + 30000));
      return [show('UTC'), show(place.zone), BODIES[kind].name, happeningText(event, place), apartOf(kind, date).toFixed(2), sizeOf(kind, far).toFixed(2), litOf(kind, date).toFixed(3), kind === 'moon' ? '' : brightOf(kind, date).toFixed(1), far.toFixed(kind === 'moon' ? 6 : 4)];
    }),
  ]);
}

// その年の、毎日の位置と見え方。位置は、その場所の日付で21時の値
export function daysCsv(kind: Seen, year: number, place: Place, sky: Sky | null): string {
  const first = noonOf(place.zone, Date.UTC(year, 0, 1, 12) - (localOf(place.zone, Date.UTC(year, 0, 1, 12)) - Date.UTC(year, 0, 1, 12)) + 3600000);
  const days = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY;
  const sweep = new Sweep(kind, place, first - DAY, first + (days + 2) * DAY);
  const turns = kind === 'moon' ? [] : stationsOf(kind, first - 200 * DAY, first + days * DAY);
  return toCsv([
    ['日付', '天体', '赤経(度、J2000)', '赤緯(度、J2000)', '星座', '動く向き', '太陽との黄経の差(度。東が正)', '太陽との間の角度(度)', '明るさ(等級)', '見かけの直径(秒角)', '光っている割合', '地球からの距離(天文単位)', '太陽からの距離(天文単位)', '光の届く時間(秒)',
      `出(${place.name}の時刻。昼の12時から次の日の12時まで)`, '南中', '南中の高さ(度)', '入'],
    ...Array.from({ length: days }, (_, n) => {
      const noon = noonOf(place.zone, first + (n + 0.25) * DAY);
      const date = noon + 9 * 3600000;
      const { way, far, at } = apparent(kind, date);
      const [ra, dec] = toEquatorial(way).map((angle) => (angle * 180) / Math.PI);
      const turn = turns.filter((one) => one.date <= date).at(-1);
      const { rise, top, high, set } = sweep.passage(noon);
      return [
        stamp(place.zone, noon).slice(0, 10), BODIES[kind].name, ra.toFixed(3), dec.toFixed(3), sky?.at(way).name ?? '', turn?.back ? '逆行' : '順行', leadOf(kind, date).toFixed(2), apartOf(kind, date).toFixed(2),
        kind === 'moon' ? '' : brightOf(kind, date).toFixed(2), sizeOf(kind, far).toFixed(2), litOf(kind, date).toFixed(3), far.toFixed(6), (kind === 'moon' ? earthAt(date) : at).length().toFixed(5), (far * LIGHT_AU).toFixed(2),
        clock(place.zone, rise), clock(place.zone, top), high.toFixed(1), clock(place.zone, set),
      ];
    }),
  ]);
}
