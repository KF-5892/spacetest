import type { Outside } from './atmosphere';
import { distanceText, sightsAt } from './sky/almanac';
import { AU_KM, BODIES, massOf } from './sky/bodies';
import type { BodyKind, PlanetKind } from './sky/bodies';
import { Path } from './sky/geodesy';
import { orbitOf } from './sky/orbits';
import { Sighting, phenomenaOn } from './sky/phenomena';
import { dayText, hourText } from './ui/daywords';
import type { Ruled } from './ui/ruler';
import type { Section, Stop } from './ui/section';
import { number, spotText, three } from './ui/words';
import type { Readout, Spot } from './world/charted';

// ============================================================
// 実習(FR-84)。問いに、自分で測った値で答える10の題。8つの惑星と月に、少なくとも1つずつある
//  - 測るのは、このアプリにある道具(日当たり・磁場・標高の地図、測る道具、計器、太陽系の地図)。ここでは、いまの景色から値を読み取り、記録してよいかを調べる
//  - 計算は、画面に出した桁の値だけで行う。紙と電卓でも、同じ答えになる
//  - 公表値と出典は、docs/06 の4.20。画面の組み立ては ui/task.ts(測る帯)と ui/labchart.ts(ノート)
// ============================================================

// 画面から読み取れる、いまの様子
export interface Probe {
  date: number;
  ready: boolean;        // 景色の用意ができていて、移動の途中でないか
  here: BodyKind | null; // いまいる天体。ロビーでは null
  aim: Readout | null;   // 照準の先の地点
  ring: { name: string; km: number } | null; // 照準の先の、土星の輪
  air: Outside | null;   // 機体の外の様子
  rule: Ruled;           // 測る道具
  north: number;         // 照準の先での、北の向き(画面の真上から右へ回る角度、度)
  sun: Spot | null;      // 景色の中で、太陽が真上に来ている所。地球は、選んだ街が正午になる向きに回してあるので、日時だけでは決まらない
  tab: string | null;    // 開いている、太陽系の地図の図。閉じていれば null
  year: { kind: BodyKind; lat: number; mean: number } | null; // 季節の図で読んでいる緯度と、1年の平均の日光(W/m2)
}

// 測る場面。link は景色を開くリンク(link.ts)、tab は太陽系の地図の図
export interface Scene {
  link?: string;
  tab?: 'now' | 'moons' | 'season' | 'field';
  kind?: BodyKind;
  date?: number;
}

export type Values = readonly number[];
export type Marks = readonly (Values | null)[]; // 手順ごとの記録。まだなら null

export interface Read {
  now: string;     // いまの読み
  why?: string;    // まだ記録できない訳と、どうすればよいか
  values?: Values; // 記録してよければ、その値
  needle?: number; // 方位磁針の向き(画面の真上から右へ回る角度、度)
}

// 手順。文の {…|…} は、マウスとキーボードで使うときの言い方と、指で使うときの言い方
export interface Step {
  name: string;
  say: string;
  scene: Scene | ((marks: Marks) => Scene);
  keep?: boolean; // 前の手順から続けるときは、景色を変えない
  date?: number;  // そのときに移す日時
  tied?: boolean; // 前の手順の記録をもとに測るので、前を測り直したら、これも測り直す
  rule?(marks: Marks): Spot | null; // 測る道具を出す。始めの点を返せば、そこに置いておく
  shifts?: readonly (readonly [name: string, by: number])[]; // 日時を動かすボタン(ミリ秒)
  read(probe: Probe, marks: Marks): Read;
  write?(values: Values): string; // 記録の書き方。なければ、見るだけで、記録しない
}

export type Source = readonly [name: string, url: string];

// 求めた値と、公表されている値
export interface Check {
  name: string;
  mine: number;
  text: string;
  book: number | readonly [low: number, high: number];
  known: string;
  from: string;  // 公表値の出どころ
  fair: number;  // 差の割合がこれより小さければ、測り方の粗さの範囲とみなす
  say?: string;  // 差の理由が、測り方の粗さではないとき
}
export interface Result {
  lines: readonly (readonly [what: string, how: string])[];
  checks: readonly Check[];
}

export interface Lab {
  id: string;
  kind: PlanetKind | 'moon';
  title: string;
  tool: string;
  back: string;
  guess: { ask: string; choices: readonly string[]; right: number };
  idea: string;
  steps: readonly Step[];
  sample: readonly Values[]; // 手順のとおりに測った見本
  solve(marks: readonly Values[]): Result;
  found: string;
  rough: string;
  based: string; // 測った値が、何から作られた値か。観測か、計算か、比べる値と同じ元かを、はっきりさせる
  more: readonly Step[];
  sources: readonly Source[];
}

// ---- 読み取りと、書き方の道具 ------------------------------------------------

const HOUR = 3600000;
const DAY = 24 * HOUR;
const { PI, abs, hypot, max, min, round, sin, cos } = Math;
const RAD = PI / 180;
const fix = (value: number, digits: number): number => Number(value.toFixed(digits));
const sharp = (value: number, digits = 3): number => Number(value.toPrecision(digits));
const when = (text: string): number => Date.parse(`${text}Z`);
const clock = (date: number): string => new Date(date).toISOString().slice(11, 16).replace(/^0/, '');
const moment = (date: number): string => `${dayText(date)} ${clock(date)}`;
const degrees = (value: number, digits = 1): string => `${number(value, digits)}°`;
const kelvin = (celsius: number): number => celsius + 273.15;
const celsius = (kelvins: number): string => `${number(kelvins - 273.15)}℃`;
const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const power = (value: number, digits = 2): string => {
  const up = Math.floor(Math.log10(value));
  return `${(value / 10 ** up).toFixed(digits)}×10${[...String(up)].map((c) => (c === '-' ? '⁻' : RAISED[Number(c)])).join('')}`;
};

// 真上から見下ろす景色と、降りた所の景色
const above = (kind: BodyKind, lat: number, lon: number, km: number, date: number, more = 'show='): Scene =>
  ({ link: `orbit=${kind}&at=${lat},${lon},${km}&look=0,-90&date=${new Date(date).toISOString()}&${more}` });
const landed = (id: string, at: string, look: string, more = 'show='): Scene => ({ link: `land=${id}&at=${at}&look=${look}&date=2027-01-10&${more}` });

const astray = (where: string): Read => ({ now: '─', why: `${where}で測ります。「戻す」で、はじめの景色に戻れます` });
const DAYS: Step['shifts'] = [['−10日', -10 * DAY], ['−1日', -DAY], ['+1日', DAY], ['+10日', 10 * DAY]];

// 球とみなした、2点の間の長さ(km)
function gap(kind: BodyKind, a: Spot, b: Spot): number {
  const [p, q] = [a.lat * RAD, b.lat * RAD];
  const s = sin((q - p) / 2) ** 2 + cos(p) * cos(q) * sin(((b.lon - a.lon) * RAD) / 2) ** 2;
  return 2 * BODIES[kind].mean * Math.asin(min(1, Math.sqrt(s)));
}

// 測る道具で、まだ線を引き終えていないときの案内。引き終えていれば null
function drawing({ rule }: Probe, kind: BodyKind, first = '始めの点', last = '終わりの点'): Read | null {
  if (!rule.on || rule.kind !== kind) return { now: '─', why: '測る道具を閉じています。「線を引き直す」で、また出せます' };
  if (rule.ends.length === 0) return { now: `${first}を、{クリックします|たたきます}` };
  if (rule.ends.length === 1) return { now: `いまの長さ ${number(rule.km ?? 0, (rule.km ?? 0) < 100 ? 1 : 0)} km`, why: `${last}を、{クリックします|たたきます}` };
  return rule.section ? null : { now: `長さ ${number(rule.km!)} km`, why: '標高のデータを待っています' };
}

// 惑星の図で読む、太陽からの距離(天文単位)
const distances = (kinds: readonly PlanetKind[], digits: number) => ({ date, tab }: Probe): Read => {
  if (tab !== 'now') return astray('太陽系の地図の「惑星」');
  const sights = sightsAt(date);
  const far = kinds.map((kind) => fix(sights.find((sight) => sight.kind === kind)!.sun, digits));
  return { now: kinds.map((kind, i) => `${BODIES[kind].name} ${number(far[i], digits)}天文単位(${distanceText(far[i] * AU_KM)})`).join(' ┆ '), values: far };
};
const farText = (kinds: readonly PlanetKind[], digits: number) => (far: Values): string => `${kinds.map((kind, i) => `${BODIES[kind].name} ${number(far[i], digits)}`).join('、')}天文単位`;

// ---- 1. 水星の1日 -----------------------------------------------------------

// 照準の先で、太陽がいちばん高くなる日を探す。again なら、2回目
const noon = (again: boolean) => ({ here, aim, date }: Probe, [first]: Marks): Read => {
  const sun = here === 'mercury' ? aim?.sun : undefined;
  if (!aim || !sun) return astray('水星の「日当たり」の地図');
  const now = `${dayText(date)} ┆ ${sun.high < 0 ? `夜(${hourText(sun.hour)})` : `太陽の高さ ${degrees(sun.high)}(${hourText(sun.hour)})`}`;
  const high = abs(sun.hour - 12) <= 0.25;
  const values = [date, fix(sun.high, 1), fix(aim.lat, 2), fix(aim.lon, 2)];
  if (!again || !first) {
    if (high) return { now, values };
    return { now, why: sun.high < 0 ? '夜です。日付を進めると、朝になります' : sun.hour < 12 ? '太陽は、まだ東の空です。日付を進めましょう' : '太陽は、もう西の空です。日付を戻しましょう' };
  }
  const days = round((date - first[0]) / DAY);
  if (gap('mercury', aim, { lat: first[2], lon: first[3] }) > 100) return { now, why: '1回目と違う所を見ています。「戻す」で、同じ所に戻れます' };
  const since = `1回目の正午から${number(days)}日`;
  if (days < 20) return { now, why: days < 1 ? '日付を、先へ進めましょう' : `${since}。もっと進めましょう` };
  if (high && days < 250) return { now, values };
  return { now, why: days > 250 || (days > 100 && sun.hour > 12 && sun.hour < 18) ? `${since}。通り過ぎました。日付を戻しましょう` : `${since}。${sun.high < 0 ? 'いまは夜です' : sun.hour < 12 ? '太陽は、東の空です' : '太陽は、西の空です'}。もっと進めましょう` };
};

const mercury: Lab = {
  id: 'mercury-day',
  kind: 'mercury',
  title: '水星の1日は、何日か',
  tool: '日当たりの地図',
  back: '水星は、太陽のまわりを88日で1周します。では、正午から次の正午まで、つまり昼と夜の1回りは、地球の何日分でしょうか。太陽がいちばん高くなる日を2回探して、その間の日数を数えます。',
  guess: { ask: '正午から次の正午までは?', choices: ['約1日', '約59日', '約88日', '約176日'], right: 3 },
  idea: '太陽がいちばん高くなるときが、そこの正午です。1日の長さは、自転だけでは決まりません。1回自転する間に公転も進み、太陽の見える向きが変わるからです。水星は、自転も公転の速さに近いほどゆっくりなので、このずれがとても大きくなります。',
  steps: [
    {
      name: '1回目の正午', say: '日付を進めて、画面の真ん中で、太陽がいちばん高くなる日(12時)を探しましょう。',
      scene: above('mercury', 0, 90, 4000, when('2027-06-01T00:00'), 'map=sun&show='), shifts: DAYS,
      read: noon(false), write: ([date, high]) => `${dayText(date)}(太陽の高さ ${degrees(high)})`,
    },
    {
      name: '次の正午', say: '同じ所で、太陽がもう一度いちばん高くなる日まで、日付を進めましょう。',
      scene: ([first]) => above('mercury', first?.[2] ?? 0, first?.[3] ?? 90, 4000, first?.[0] ?? when('2027-06-18T00:00'), 'map=sun&show='), keep: true, tied: true, shifts: DAYS,
      read: noon(true), write: ([date, high]) => `${dayText(date)}(太陽の高さ ${degrees(high)})`,
    },
  ],
  sample: [[when('2027-06-18T00:00'), 89, 0, 90], [when('2027-12-11T00:00'), 89.2, 0, 90]],
  solve([[from], [to]]) {
    const days = round((to - from) / DAY);
    const years = fix(days / 87.97, 2);
    const turns = 1 + years;
    const turn = fix(days / turns, 1);
    return {
      lines: [
        ['正午から次の正午まで', `${dayText(from)} → ${dayText(to)} = ${days}日`],
        ['その間の公転', `${days}日 ÷ 87.97日 = ${number(years, 2)}周`],
        ['その間の自転', `1回(太陽に対する回転) + ${number(years, 2)}回(公転の分) = ${number(turns, 2)}回`],
        ['自転1回の長さ', `${days}日 ÷ ${number(turns, 2)}回 = ${number(turn, 1)}日`],
      ],
      checks: [
        { name: '昼と夜の1回り', mine: days, text: `${days}日`, book: 176, known: '176日', from: 'NASA(水星)', fair: 0.02 },
        { name: '自転1回の長さ', mine: turn, text: `${number(turn, 1)}日`, book: 59, known: '59日', from: 'NASA(水星)', fair: 0.03 },
      ],
    };
  },
  found: '水星の1日は176日で、2年分にあたります。太陽のまわりを2周する間に、3回自転するからです。昼が約88日も続くので、地面は約430℃まで熱くなります。熱をためる大気がなく、夜も同じくらい長いので、夜には約−180℃まで冷えます。',
  rough: '日付を1日ずつ動かすので、正午の日は、1日ほどずれることがあります。それでも、176日に対しては1%ほどの違いです。',
  based: '太陽の高さは、水星の位置(NASA/JPL の天体暦)と、自転の軸と速さ(国際天文学連合の値)から計算しています。確かめられるのは、公転と自転の速さから、1日の長さが決まるしくみです。',
  more: [
    {
      name: '経度0°の正午', say: '経度0°の所です。正午の前後の時刻を、1日ずつ追いましょう。進み方は、いつも同じでしょうか。',
      scene: above('mercury', 0, 0, 4000, when('2027-01-25T00:00'), 'map=sun&show='), shifts: DAYS, read: (probe) => ({ now: noon(false)(probe, []).now }),
    },
    {
      name: '金星の1日', say: '金星でも、正午から次の正午までを数えましょう。答えは、太陽系の地図の「比較」で確かめられます。',
      scene: above('venus', 0, 0, 9000, when('2027-04-01T00:00'), 'map=sun&show='), shifts: DAYS,
      read: ({ here, aim, date }) => (here === 'venus' && aim?.sun ? { now: `${dayText(date)} ┆ ${aim.sun.high < 0 ? '夜' : `太陽の高さ ${degrees(aim.sun.high)}`}(${hourText(aim.sun.hour)})` } : astray('金星の「日当たり」の地図')),
    },
  ],
  sources: [['NASA(水星)', 'https://science.nasa.gov/mercury/facts/']],
};

// ---- 2. 金星の暑さ -----------------------------------------------------------

const SUNLIGHT = 1361; // 1天文単位での日光(W/m2)
const BLACK = 5.67e-8; // シュテファン・ボルツマンの定数(W/m2/K4)
const even = (au: number, back: number): number => ((SUNLIGHT / au ** 2) * (1 - back) / 4 / BLACK) ** 0.25; // 受ける光と、出す赤外線がつり合う温度(K)
const ON_VENUS = '2,500';

const heat = (low: boolean) => ({ here, air }: Probe, [, first]: Marks): Read => {
  if (here !== 'venus' || air?.zone !== 'venus') return astray('金星の空');
  const values = [fix(air.at!, 1), round(air.celsius)];
  const now = `標高 ${number(values[0], 1)} km ┆ 気温 ${number(values[1])}℃`;
  if (!low || !first) return values[0] >= 10 ? { now, values } : { now, why: '標高10 kmより上まで、昇りましょう' };
  return values[0] <= first[0] - 4 ? { now, values } : { now, why: `さっき(標高${number(first[0], 1)} km)より、4 km以上低い所まで降りましょう` };
};
const heatText = ([high, warm]: Values): string => `標高 ${number(high, 1)} kmで ${number(warm)}℃`;

const venus: Lab = {
  id: 'venus-heat',
  kind: 'venus',
  title: '金星は、なぜ水星より熱いのか',
  tool: '惑星の表と、気温計',
  back: '金星の地面は、太陽にもっと近い水星の昼よりも熱く、夜になっても冷えません。太陽の光だけなら何℃になるはずかを計算し、測った気温と比べて、差がどこから来るのかを考えます。',
  guess: { ask: '温室効果がなく、太陽の光だけで温まるとしたら、金星は平均で何℃?', choices: ['約460℃', '約100℃', '約−40℃'], right: 2 },
  idea: '温まった物は、赤外線を出して冷えます。受ける光と、出す赤外線がつり合う温度は、光の強さから計算できます。熱い物ほど、絶対温度(℃に273を足した値)の4乗に比例して、強い赤外線を出すからです。実際の地面がそれより熱ければ、大気が赤外線をさえぎって、熱を逃がしにくくしていることになります。これが温室効果です。',
  steps: [
    {
      name: '太陽からの距離', say: '金星と地球の、太陽からの距離を記録します(1天文単位は、太陽と地球の平均の距離)。',
      scene: { tab: 'now', kind: 'venus', date: when('2027-01-10T00:00') }, read: distances(['venus', 'earth'], 3), write: farText(['venus', 'earth'], 3),
    },
    {
      name: '高い所の気温', say: '標高10 kmより上の空で、気温を記録します。', scene: landed('maat', '2.967,-165.21,15000', '0,-25'), read: heat(false), write: heatText,
    },
    {
      name: '低い所の気温', say: '{Fキー|「下降」のボタン}で降りて、地面の近くの気温を記録します。', scene: landed('maat', '2.967,-165.21,9000', '0,-25'), keep: true, tied: true, read: heat(true), write: heatText,
    },
  ],
  sample: [[0.719, 0.983], [15, 346], [2, 447]],
  solve([[far, home], [high, cool], [low, warm]]) {
    const light = round(SUNLIGHT / far ** 2);
    const taken = round((light * 0.24) / 4);
    const alone = sharp(even(far, 0.76));
    const fall = fix((warm - cool) / (high - low), 1);
    const ground = round(warm + fall * low);
    const earth = even(home, 0.3) - 273.15;
    return {
      lines: [
        ['金星に届く光', `1,361 W/m² ÷ ${number(far, 3)}² = ${number(light)} W/m²`],
        ['吸い取る光', `${number(light)} × (1 − 0.76) ÷ 4 = ${taken} W/m²。光の76%は、雲がはね返します。÷4は、球の全体にならすためです`],
        ['光だけでつり合う温度', `(${taken} ÷ 5.67×10⁻⁸)の4乗根 = ${alone} K = ${celsius(alone)}`],
        ['気温の変わり方', `(${number(warm)} − ${number(cool)})℃ ÷ (${number(high, 1)} − ${number(low, 1)}) km = 1 kmごとに${number(fall, 1)}℃`],
        ['標高0の地面の気温', `${number(warm)} + ${number(fall, 1)} × ${number(low, 1)} = ${number(ground)}℃`],
        ['温室効果', `${number(ground)} − (${celsius(alone).slice(0, -1)}) = ${number(ground - round(alone - 273.15))}℃`],
        ['地球で同じ計算をすると', `光だけなら${number(earth)}℃(光の30%をはね返すとして)。実際の平均は約15℃なので、温室効果は約${number(15 - earth)}℃`],
      ],
      checks: [
        { name: '光だけでつり合う温度', mine: alone, text: `${celsius(alone)}(${alone} K)`, book: 232, known: '−41℃(232 K)', from: '金星の研究のまとめ(2024年)', fair: 0.03 },
        { name: '気温の変わり方', mine: fall, text: `${number(fall, 1)}℃/km`, book: 8, known: '約8℃/km', from: '金星の研究のまとめ(2024年)', fair: 0.08 },
        { name: '地面の気温', mine: kelvin(ground), text: `${number(ground)}℃(${number(kelvin(ground))} K)`, book: 735, known: '約462℃(735 K)', from: '金星の研究のまとめ(2024年)', fair: 0.03 },
      ],
    };
  },
  found: '金星の地面は、太陽の光だけで決まる温度より、約500℃も熱くなっています。地球の約93倍の気圧の、厚い二酸化炭素の大気が、赤外線をさえぎって熱をためているからです。金星の雲は光の4分の3をはね返すので、光だけで決まる温度は、地球よりも低いほどです。水星には熱をためる大気がないので、昼でも金星より冷たく、夜は凍りつきます。',
  rough: `光をはね返す割合は、0.76としました。0.7〜0.82とする研究もあり、0.01違うごとに、つり合う温度は2〜3℃変わります。この機体が降りられるのは、地面から約${ON_VENUS} mの高さまでなので、地面の気温は、変わり方から見積もっています。`,
  based: '気温は、金星に入った探査機の測定をまとめた、標準の大気の表(1985年)を、標高で読んだ値です。いまの天気ではありません。',
  more: [
    {
      name: 'マクスウェル山脈', say: '標高約10 kmの山の上を飛んでいます。気温を予想してから、降りて確かめましょう。', scene: landed('maxwell', '65.2,3.3,18000', '0,-25'),
      read: (probe) => (probe.air?.zone === 'venus' ? { now: `標高 ${number(probe.air.at!, 1)} km ┆ 気温 ${number(probe.air.celsius)}℃ ┆ 気圧 ${number(probe.air.hpa)} hPa` } : astray('金星の空')),
    },
  ],
  sources: [['金星の研究のまとめ(2024年)', 'https://arxiv.org/pdf/2404.07669'], ['NASA(金星)', 'https://science.nasa.gov/venus/venus-facts/'], ['標準大気(NASA)', 'https://ntrs.nasa.gov/citations/19770009539']],
};

// ---- 3. 地球の大きさ ---------------------------------------------------------

const TOKYO: Spot = { lat: 35.68, lon: 139.77 };
const SOLSTICE = when('2027-06-21T03:00');

// 太陽が真上に来ている所が sun のときの、その地点での太陽の高さ(度)
const sunHigh = (sun: Spot, { lat, lon }: Spot): number =>
  Math.asin(sin(lat * RAD) * sin(sun.lat * RAD) + cos(lat * RAD) * cos(sun.lat * RAD) * cos((lon - sun.lon) * RAD)) / RAD;

// 南北に引いた線の、緯度1°あたりの長さ
const perDegree = ({ rule: { on, km, ends: [a, b] } }: Probe): Read => {
  if (!on || !km || !a || !b) return { now: '「測る」で、線を引きます' };
  const wide = abs(a.lat - b.lat);
  return wide < 1 || abs(a.lon - b.lon) > 0.5 ? { now: `距離 ${number(km)} km`, why: '南北にまっすぐ引くと、1°あたりの長さが出ます' } : { now: `${number(km)} km ÷ ${number(wide, 1)}° ┆ 1°あたり ${number(km / wide, 1)} km` };
};

const earthSize: Lab = {
  id: 'earth-size',
  kind: 'earth',
  title: '地球1周は、何kmか',
  tool: '日当たりの地図と、測る道具',
  back: '2200年以上前、ギリシャのエラトステネスは、エジプトの2つの町で、夏至の日の太陽の高さが違うことから、地球1周の長さを初めて見積もりました。同じやり方で、東京と、太陽が真上に来ている所を使って求めます。',
  guess: { ask: '同じ時刻に、太陽の高さが12°違う2か所は、何km離れている?', choices: ['約140 km', '約1,400 km', '約14,000 km'], right: 1 },
  idea: '太陽はとても遠いので、光は、どこでもほぼ同じ向きに届きます。それでも太陽の高さが場所で違うのは、地面が丸いからです。太陽が真上の所と、真上から12°ずれて見える所は、地球の中心から見ても12°離れています。その間の長さが分かれば、360°の分、つまり1周の長さが求められます。',
  steps: [
    {
      name: '東京の太陽の高さ', say: '夏至の日の、東京の正午ごろです。太陽の高さを記録します。',
      scene: above('earth', TOKYO.lat, TOKYO.lon, 9000, SOLSTICE, 'map=sun&show='),
      read({ here, aim, date }) {
        if (here !== 'earth' || !aim?.sun) return astray('地球の「日当たり」の地図');
        const high = fix(aim.sun.high, 2);
        const now = `太陽の高さ ${degrees(high, 2)} ┆ ${spotText(aim, 1)}`;
        if (high < 20) return { now, why: '太陽が低すぎるか、沈んでいます。明るい所へ、照準を動かしましょう' };
        return high > 86 ? { now, why: '太陽が、ほぼ真上です。もっと離れた所で測りましょう' } : { now, values: [high, fix(aim.lat, 3), fix(aim.lon, 3), date] };
      },
      write: ([high, lat, lon]) => `太陽の高さ ${degrees(high, 2)}(${spotText({ lat, lon }, 1)})`,
    },
    {
      name: '太陽が真上の所まで', say: '「太陽が真上」の印{をクリックして|に照準を合わせ、「照準で決める」を押して}、さっき測った所(A)からの距離を測ります。',
      scene: ([first]) => above('earth', first?.[1] ?? TOKYO.lat, first?.[2] ?? TOKYO.lon, 9000, first?.[3] ?? SOLSTICE, 'map=sun&show='), keep: true, tied: true,
      rule: ([first]) => (first ? { lat: first[1], lon: first[2] } : TOKYO),
      read({ here, rule, date, sun }, [first]) {
        if (here !== 'earth' || !sun || rule.kind !== 'earth' || !rule.on) return drawing({ rule } as Probe, 'earth')!;
        if (first && abs(date - first[3]) > 60000) return { now: '─', why: '太陽の高さを測ったときと、日時が違います。「戻す」で合わせましょう' };
        if (!rule.to || rule.km === null) return { now: 'いまの長さ 0 km', why: '「太陽が真上」の印{をクリックします|に、照準を合わせます}' };
        const high = sunHigh(sun, rule.to);
        const now = `距離 ${number(rule.km)} km ┆ そこでの太陽の高さ ${degrees(high)}`;
        if (rule.ends.length < 2) return { now, why: high < 89.5 ? '太陽の高さが90°になる所(「太陽が真上」の印)を探しましょう' : 'ここです。{クリックして決めましょう|「照準で決める」を押しましょう}' };
        return high < 89.5 ? { now, why: '太陽が真上の所から、ずれています。「線を引き直す」で、やり直しましょう' } : { now, values: [round(rule.km), fix(high, 1)] };
      },
      write: ([km, high]) => `${number(km)} km(そこでの太陽の高さ ${degrees(high)})`,
    },
  ],
  sample: [[77.75, TOKYO.lat, TOKYO.lon, SOLSTICE], [1357, 89.9]],
  solve([[high], [km]]) {
    const angle = fix(90 - high, 2);
    const around = sharp((km * 360) / angle);
    const wide = sharp(around / PI);
    return {
      lines: [
        ['太陽の高さの違い', `90° − ${degrees(high, 2)} = ${degrees(angle, 2)}`],
        ['1周は、その何倍か', `360° ÷ ${degrees(angle, 2)} = ${number(360 / angle, 1)}倍`],
        ['地球1周', `${number(km)} km × 360 ÷ ${number(angle, 2)} = 約${number(around)} km`],
        ['直径', `${number(around)} km ÷ 3.14 = 約${number(wide)} km`],
      ],
      checks: [
        { name: '地球1周', mine: around, text: `約${number(around)} km`, book: 40074, known: '40,074 km(赤道の直径 × 3.1416)', from: 'NASA(地球)', fair: 0.03 },
        { name: '直径', mine: wide, text: `約${number(wide)} km`, book: 12756, known: '12,756 km(赤道)', from: 'NASA(地球)', fair: 0.03 },
      ],
    };
  },
  found: '影の長さから分かる太陽の高さと、2か所の間の長さだけで、地球の大きさが求められます。2009年と2010年には、200以上の学校の15,000人を超える生徒が、同じ方法で地球の半径を求め、6,290 kmと6,375 kmという答えを得ました(実際は6,378 km)。',
  rough: '「太陽が真上」の印から0.5°ずれると、1周の長さは約4%ずれます。角度の差が小さいほど、このずれは大きく効きます。',
  based: 'このアプリの距離は、すでに分かっている地球の大きさから計算しています。確かめられるのは、角度と距離から1周の長さが求まるしくみです。出典の論文では、2つの町で棒の影を測り、間の道のりを車の距離計で測って、実際より1.4%小さい値を得ました。',
  more: [
    {
      name: '緯度1°の長さ(北のほう)', say: '北緯65°から52°まで、南北に13°の線です。1°あたりの長さを、次の「赤道の近く」と比べましょう。',
      scene: above('earth', 58.5, 140, 7000, SOLSTICE, 'show=grid&line=65,140,52,140'), read: perDegree,
    },
    {
      name: '緯度1°の長さ(赤道の近く)', say: '北緯13°から赤道まで、同じ13°の線です。北の線より短いのは、地球が、赤道のあたりでふくらみ、極のほうで平らな形だからです。',
      scene: above('earth', 6.5, 140, 7000, SOLSTICE, 'show=grid&line=13,140,0,140'), read: perDegree,
    },
  ],
  sources: [['同じ方法で測った論文(2011年)', 'https://arxiv.org/pdf/1109.4957'], ['NASA(地球)', 'https://science.nasa.gov/earth/facts/']],
};

// ---- 4. 北磁極 --------------------------------------------------------------

const YEARS = [1950, 2000, 2025].map((year) => when(`${year}-01-01T00:00`));

const upright = ({ here, aim, north }: Probe): Read => {
  if (here !== 'earth' || !aim?.field) return astray('地球の「磁場」の地図');
  const { dip, turn } = aim.field;
  const now = `伏角 ${degrees(dip, 2)} ┆ ${spotText(aim, 1)}`;
  const needle = north + turn;
  if (dip < 0) return { now, needle, why: '南半球の側です。北へ動かしましょう' };
  if (dip >= 89.8) return { now, needle, values: [fix(aim.lat, 2), fix(aim.lon, 2)] };
  return { now, needle, why: dip > 89 ? 'あと少しです。針の指すほうへ、動かしましょう' : '針の指すほうへ、照準を動かしましょう' };
};
const poleText = ([lat, lon]: Values): string => spotText({ lat, lon }, 1);

const earthPole: Lab = {
  id: 'earth-pole',
  kind: 'earth',
  title: '北磁極は、動いているか',
  tool: '磁場の地図',
  back: '方位磁針のN極は、北極点ではなく、「北磁極」のほうを、おおよそ指します。北磁極では磁力が真下を向くので、針は立ってしまいます。1831年に初めて現地で測られてから、北磁極は同じ所にあるのでしょうか。3つの年で位置を探し、動いた速さを求めます。',
  guess: { ask: '1950年から2025年までの北磁極は?', choices: ['ほとんど動いていない', '同じ速さで動いている', '2000年より後のほうが速い', '2000年より後のほうが遅い'], right: 2 },
  idea: '磁力が、水平から下へ傾く角度を「伏角」といいます。伏角が90°になる所が、北磁極です。離れた所では、方位磁針の指すほうへ進めば、近づけます。年ごとの位置が分かれば、その間の距離を年数で割って、速さが求められます。',
  steps: YEARS.map((date, i) => ({
    name: `${new Date(date).getUTCFullYear()}年の北磁極`,
    say: i ? `${new Date(date).getUTCFullYear()}年にしました。伏角が90°になる所は、どこへ動いたでしょうか。` : '1950年です。{ドラッグで|なぞって}照準を針のほうへ動かし、伏角が90°の所を探しましょう。',
    scene: above('earth', [72, 78, 83][i], [-98, -100, -115][i], 3000, date, 'map=field&show=plain'), keep: i > 0, date,
    read: upright, write: poleText,
  })),
  sample: [[74.66, -100.94], [81.06, -109.87], [85.75, 138.9]],
  solve(marks) {
    const spots = marks.map(([lat, lon]) => ({ lat, lon }));
    const [old, late] = [0, 1].map((i) => round(new Path('earth', spots[i], spots[i + 1]).km));
    const [slow, fast] = [fix(old / 50, 1), fix(late / 25, 1)];
    return {
      lines: [
        ['1950年 → 2000年', `${number(old)} km ÷ 50年 = 1年に${number(slow, 1)} km`],
        ['2000年 → 2025年', `${number(late)} km ÷ 25年 = 1年に${number(fast, 1)} km`],
        ['速さの比', `${number(fast, 1)} ÷ ${number(slow, 1)} = ${number(fast / slow, 1)}倍`],
      ],
      checks: [
        { name: '2000年までの速さ', mine: slow, text: `${number(slow, 1)} km/年`, book: [0, 15], known: '0〜15 km/年(1990年ごろまで)', from: '北磁極の研究(2020年)', fair: 0.15 },
        { name: '2000年からの速さ', mine: fast, text: `${number(fast, 1)} km/年`, book: [50, 60], known: '50〜60 km/年(2005年ごろから)', from: '北磁極の研究(2020年)', fair: 0.15 },
      ],
    };
  },
  found: '北磁極は、カナダからシベリアのほうへ動いています。1990年から2005年の間に急に速くなり、2017年には北極点から390 kmの所を通り過ぎました。北極のあたりの磁場は、カナダとシベリアの、磁力の強い2つの所のつり合いで決まっています。地球の中の、溶けた鉄の流れが変わり、カナダの側が弱まったので、シベリアの側へ引かれたとみられます。スマートフォンなどの方位に使う磁場の模型は、このために、2019年に予定より早く作り直されました。',
  rough: '伏角が0.2°違うと、場所は約40 kmずれます。速さにすると、1年に1〜2 kmの違いです。',
  based: '磁場は、世界の観測所と人工衛星の測定に合わせて作られた模型、国際標準地球磁場(IGRF-14)の値です。',
  more: [
    {
      name: '南磁極', say: '南磁極では、伏角が−90°になり、磁力は真上を向きます。針の指すほうと逆へ、照準を動かして探しましょう。',
      scene: above('earth', -72, 125, 3000, YEARS[2], 'map=field&show=plain'),
      read: (probe) => (probe.here === 'earth' && probe.aim?.field ? { now: `伏角 ${degrees(probe.aim.field.dip, 2)} ┆ ${spotText(probe.aim, 1)}`, needle: probe.north + probe.aim.field.turn } : astray('地球の「磁場」の地図')),
    },
    {
      name: '1900年からの道', say: '「磁場」の図の、北極の側の地図に、1900年からの北磁極の道があります。', scene: { tab: 'field', kind: 'earth', date: YEARS[2] }, read: () => ({ now: '' }),
    },
  ],
  sources: [['北磁極の研究(2020年)', 'https://arxiv.org/pdf/2010.11033']],
};

// ---- 5. 月のクレーター ---------------------------------------------------------

interface Crater extends Spot {
  name: string;
  wide: number; // およその直径(km)
  scene: Scene;
}
const HALF = when('2027-01-18T12:00'); // ティコのあたりで、朝日が昇って2日ほどたち、起伏がよく見えるころ
const CRATERS: readonly Crater[] = [
  { name: 'ハドリーC', lat: 25.5, lon: 2.8, wide: 6, scene: landed('hadley', '25.5,2.8,11000', '0,-90', 'show=names') },
  { name: 'シャクルトン', lat: -89.67, lon: 129.78, wide: 21, scene: landed('shackleton', '-89.67,129.78,36000', '0,-90', 'show=names') },
  { name: 'ティコ', lat: -43.3, lon: -11.22, wide: 85, scene: above('moon', -43.3, -11.22, 160, HALF, 'show=names') },
  { name: 'クラビウス', lat: -58.62, lon: -14.73, wide: 231, scene: above('moon', -58.62, -14.73, 400, HALF, 'show=names') },
];

// 断面から、クレーターの直径と深さ(km)を読む。外にも高い土地が続くので、ふちは、いちばん高い所とほぼ同じ高さ(差は深さの5%まで)に、
// 内側から初めて届いて、登りきった所とする。底は、低いほうから1割の所の高さ。底にある、あとからできたクレーターに惑わされないため
let lately: { section: Section; read: Read } | null = null; // 断面が変わるまで、計算し直さない
function crossing(probe: Probe, crater: Crater): Read {
  if (probe.here !== 'moon') return astray(`月の${crater.name}`);
  const wait = drawing(probe, 'moon', 'クレーターの外の点', '反対側の、外の点');
  if (wait) return wait;
  const { section } = probe.rule as { section: Section };
  if (lately?.section === section) return lately.read;
  const { wide, name } = crater;
  const { stops, km } = section;
  const off = stops.map((stop) => gap('moon', stop, crater));
  const middle = off.indexOf(min(...off));
  // 中心から線の端まで順に並べて、ふちを探す。線の端がいちばん高ければ、まだ途中
  const rim = (side: readonly Stop[], far: readonly number[]): Stop | null => {
    const near = side.filter((_, i) => far[i] > 0.35 * wide && far[i] < 0.65 * wide);
    const top = max(...near.map(({ height }) => height));
    let i = near.findIndex(({ height }) => height >= top - 0.05 * (top - section.low));
    while (i + 1 < near.length && near[i + 1].height > near[i].height) i++;
    return near[i] === side[side.length - 1] ? null : near[i] ?? null;
  };
  const [a, b] = [rim(stops.slice(0, middle + 1).reverse(), off.slice(0, middle + 1).reverse()), rim(stops.slice(middle), off.slice(middle))];
  const now = `線の長さ ${number(km, 1)} km`;
  const read = ((): Read => {
    if (off[middle] > 0.25 * wide) return { now, why: `${name}の真ん中を通るように、線を引き直しましょう` };
    if (off[0] < 0.5 * wide || off[off.length - 1] < 0.5 * wide || !a || !b) return { now, why: 'ふちの外まで届いていません。もっと長く、引き直しましょう' };
    if (km > 3 * wide) return { now, why: '線が長すぎます。ふちのすぐ外から、引き直しましょう' };
    const inside = stops.filter((stop) => stop.km > a.km && stop.km < b.km).map(({ height }) => height).sort((one, other) => one - other);
    const [across, deep] = [sharp(b.km - a.km), sharp(((a.height + b.height) / 2 - inside[Math.floor(inside.length / 10)]) / 1000)];
    return { now: `直径 ${three(across)} km ┆ 深さ ${three(deep)} km`, values: [across, deep] };
  })();
  lately = { section, read };
  return read;
}
const craterText = ([across, deep]: Values): string => `直径 ${three(across)} km、深さ ${three(deep)} km`;
const ruled = { say: '{クリックで|たたいて}、クレーターの外から、真ん中を通って、反対側の外まで、線を引きます。', rule: () => null };

const moon: Lab = {
  id: 'moon-craters',
  kind: 'moon',
  title: 'クレーターは、大きいほど深いか',
  tool: '測る道具の断面',
  back: '月には、大きさのまったく違うクレーターが、数えきれないほどあります。直径が10倍になると、深さも10倍になるでしょうか。大きさの違う4つのクレーターの断面を測って、比べます。',
  guess: { ask: '直径が10倍のクレーターは、深さが何倍?', choices: ['いつも約10倍', '小さいうちは約10倍、大きくなると2倍以下', 'いつも約2倍', 'ほとんど変わらない'], right: 1 },
  idea: '直径は、ふちからふちまでの長さです。深さは、両側のふちの高さの平均と、底の高さとの差です。クレーターの真ん中を通る線を引くと、断面から、どちらも読み取れます。',
  steps: CRATERS.map((crater) => ({ name: crater.name, scene: crater.scene, ...ruled, read: (probe) => crossing(probe, crater), write: craterText })),
  sample: [[5.9, 1.09], [20.3, 3.88], [85, 4.7], [231, 4.82]],
  solve(marks) {
    const ratio = (i: number) => marks[i][0] / marks[i][1];
    const grow = (from: number, to: number): string => `直径 ${number(marks[to][0] / marks[from][0], 1)}倍で、深さ ${number(marks[to][1] / marks[from][1], 1)}倍`;
    return {
      lines: [
        ...CRATERS.map(({ name }, i): [string, string] => [name, `直径 ${three(marks[i][0])} ÷ 深さ ${three(marks[i][1])} = ${number(ratio(i))}。深さは、直径の約${number(ratio(i))}分の1`]),
        ['ハドリーC → シャクルトン', grow(0, 1)],
        ['シャクルトン → クラビウス', grow(1, 3)],
      ],
      checks: [
        { name: 'ハドリーCの、深さ ÷ 直径', mine: 1 / ratio(0), text: number(1 / ratio(0), 2), book: [1 / 7, 1 / 5], known: '0.14〜0.20(小さなクレーター)', from: '月のクレーターの研究(2020年)', fair: 0.1 },
        { name: 'シャクルトンの深さ', mine: marks[1][1], text: `${three(marks[1][1])} km`, book: 4, known: '4 km(直径21 km)', from: 'NASA(シャクルトン)', fair: 0.1 },
        { name: 'ティコの深さ', mine: marks[2][1], text: `${three(marks[2][1])} km`, book: 4.7, known: '4.7 km(直径82 km)', from: 'NASA(ティコ)', fair: 0.1 },
      ],
    };
  },
  found: '直径15 kmくらいまでのクレーターは、おわんの形で、深さは直径の5分の1から7分の1です。もっと大きくなると、あいた深い穴は、まわりの重さを支えきれずに、広くて浅い形へ変わります。底は平らになり、壁は段になり、真ん中が盛り上がります(中央丘)。この境目は、月では直径15〜21 kmほどで、重力の強い天体ほど小さくなります。地球では、もっと小さなクレーターでも、浅い形になります。',
  rough: 'ふちの外にも高い土地が続くので、内側から登って、いちばん高い所とほぼ同じ高さに初めて届いた所を、ふちとしています。底の高さは、低いほうから1割の所の値です。クラビウスの底にある、あとからできたクレーターを、底と取り違えないためです。クラビウスは、底の平原が約38.5億〜32億年前にできた、古いクレーターです(「地質」の地図)。長い間に形が崩れて、若いものより浅くなっています。',
  based: '標高は、探査機 LRO のレーザー高度計と、探査機「かぐや」の写真などから作られた、実際の地形です。',
  more: [
    {
      name: '直径700 mのクレーター', say: 'アポロ17号が降りた谷の、小さなクレーターです。深さは、直径の何分の1でしょう。ハドリーCと違う訳も、考えましょう。',
      scene: landed('apollo17', '20.19,30.727,1500', '0,-90'), rule: () => null, read: (probe) => crossing(probe, { name: 'クレーター', lat: 20.19, lon: 30.727, wide: 0.68, scene: {} }),
    },
    {
      name: 'コペルニクス', say: 'コペルニクスは、若くて形のよい、大きなクレーターです。測った点は、グラフの線に乗るでしょうか。',
      scene: above('moon', 9.62, -20.08, 180, when('2027-01-17T12:00'), 'show=names'), rule: () => null, read: (probe) => crossing(probe, { name: 'コペルニクス', lat: 9.62, lon: -20.08, wide: 96, scene: {} }),
    },
  ],
  sources: [
    ['月のクレーターの研究(2020年)', 'https://arxiv.org/pdf/2103.00291'], ['クレーターの大きさの式(2022年)', 'https://arxiv.org/pdf/2203.07476'],
    ['NASA(シャクルトン)', 'https://science.nasa.gov/svs/visualizing-shackleton-crater/'], ['NASA(ティコ)', 'https://science.nasa.gov/resource/tycho-craters-central-peak-on-the-moon'],
  ],
};

// ---- 6. オリンポス山 ----------------------------------------------------------

const SUMMIT: Spot = { lat: 17.35, lon: -133.44 };
const FUJI = 3.776;
const OLYMPUS = above('mars', 18.3, -133.2, 1000, when('2027-01-10T00:00'), 'map=height&show=names');

const slopeDown: Step['read'] = (probe) => {
  if (probe.here !== 'mars') return astray('火星のオリンポス山');
  const wait = drawing(probe, 'mars', '頂上の点', '西の、ふもとの点');
  if (wait) return wait;
  const { stops, km } = probe.rule.section!;
  const ends = [stops[0], stops[stops.length - 1]].sort((a, b) => b.height - a.height);
  const drop = fix((ends[0].height - ends[1].height) / 1000, 1);
  const now = `長さ ${number(km)} km ┆ 標高の差 ${number(drop, 1)} km`;
  if (gap('mars', ends[0], SUMMIT) > 130 || ends[0].height < 17000) return { now, why: '高いほうの点が、頂上から離れています。いちばん高い所から、引き直しましょう' };
  if (drop < 15) return { now, why: 'まだ斜面の途中です。がけの外の、平らなふもとまで、引き直しましょう' };
  return km > 520 ? { now, why: 'ふもとより、ずっと先まで延びています。引き直しましょう' } : { now, values: [round(km), drop] };
};
const acrossTop: Step['read'] = (probe) => {
  if (probe.here !== 'mars') return astray('火星のオリンポス山');
  const wait = drawing(probe, 'mars', '西の、ふもとの点', '東の、ふもとの点');
  if (wait) return wait;
  const { stops, km } = probe.rule.section!;
  const now = `幅 ${number(km)} km`;
  if (min(...stops.map((stop) => gap('mars', stop, SUMMIT))) > 100) return { now, why: '頂上の近くを通るように、引き直しましょう' };
  if (max(stops[0].height, stops[stops.length - 1].height) > 6000) return { now, why: 'まだ斜面の途中です。両方の端を、平らなふもとまで延ばしましょう' };
  return km > 900 ? { now, why: 'ふもとより、ずっと先まで延びています。引き直しましょう' } : { now, values: [round(km)] };
};

const mars: Lab = {
  id: 'mars-olympus',
  kind: 'mars',
  title: 'オリンポス山は、どれだけ大きいか',
  tool: '標高の地図と、測る道具',
  back: '火星のオリンポス山は、太陽系でいちばん大きな火山です。高さと、すその広がりを測って、斜面の傾きと体積を求め、地球の山と比べます。',
  guess: { ask: 'ふもとから頂上までの、平均の傾きは?', choices: ['30°くらい', '15°くらい', '3〜4°くらい'], right: 2 },
  idea: '高さは、頂上とふもとの標高の差です。そこまでの水平の長さも分かれば、斜面の傾きが求められます。体積は、山を円すいとみなして、底の面積 × 高さ ÷ 3 で見積もります。断面の図は、縦を大きく伸ばして描くことがあるので、見た目ではなく、数字で確かめます。',
  steps: [
    { name: '頂上からふもとまで', say: 'いちばん高い所(頂上)から、西の、がけの外のふもとまで、線を引きます。', scene: OLYMPUS, rule: () => null, read: slopeDown, write: ([km, drop]) => `長さ ${number(km)} km、標高の差 ${number(drop, 1)} km` },
    { name: '山の幅', say: '頂上を通って、西のふもとから、東のふもとまで、線を引きます。', scene: OLYMPUS, keep: true, rule: () => null, read: acrossTop, write: ([km]) => `${number(km)} km` },
  ],
  sample: [[377, 22.3], [640]],
  solve([[km, drop], [wide]]) {
    const slope = fix(Math.atan(drop / km) / RAD, 1);
    const volume = sharp((PI * (wide / 2) ** 2 * drop) / 3, 2);
    return {
      lines: [
        ['斜面の傾き', `${number(drop, 1)} ÷ ${number(km)} = ${number(drop / km, 3)} → ${degrees(slope)}(タンジェントが${number(drop / km, 3)}になる角度)`],
        ['体積', `3.14 × (${number(wide)} ÷ 2)² × ${number(drop, 1)} ÷ 3 = 約${number(volume / 1e4)}万 km³`],
        ['富士山と比べると', `${number(drop, 1)} ÷ ${FUJI} = 高さは${number(drop / FUJI, 1)}倍`],
        ['マウナロアと比べると', `${number(drop, 1)} ÷ 10 = 海の底から測ったハワイのマウナロア(約10 km)の、${number(drop / 10, 1)}倍`],
      ],
      checks: [
        { name: 'ふもとからの高さ', mine: drop, text: `${number(drop, 1)} km`, book: [22, 23], known: '22〜23 km', from: 'ESAと、NASA(火山の比較)', fair: 0.1 },
      ],
    };
  },
  found: 'オリンポス山は、高さ22 kmの巨大な山なのに、斜面の傾きは3〜4°しかありません。溶岩が何度も遠くまで流れて、盾を伏せたような、平たい形に積もったからです。地球のハワイでは、プレートが動くので、火山は次々に場所を変え、島の列になります。火星のプレートは動かないので、同じ場所に溶岩が積もり続けて、1つの大きな山になりました。重力が弱いことも、溶岩を高くまで押し上げるのに役立ったとみられます。',
  rough: 'ふもとの高さは、西と東で3 kmほど違います。どこをふもとと見るかで、幅は600〜700 km、体積は3割ほど変わります。頂上の標高は、地図の点の間隔でならされて、実際より約120 m低く出ます。',
  based: '標高は、火星を回る探査機のレーザー高度計と立体写真で測られた、実際の地形です。この地図では、約2.6 kmごとの平均を使っています。',
  more: [
    {
      name: '日本に置いてみる', say: 'オリンポス山の幅と同じ長さの線を、東京から引いてみましょう。どこまで届くでしょうか。',
      scene: above('earth', 36.5, 137, 1800, when('2027-01-10T00:00')), rule: () => TOKYO,
      read: ({ rule }, [, wide]) => ({ now: `${rule.on && rule.km ? `東京から ${number(rule.km)} km` : '─'}${wide ? ` ┆ 測った山の幅 ${number(wide[0])} km` : ''}` }),
    },
    {
      name: '頂上のカルデラ', say: '頂上のくぼみ(カルデラ)は、溶岩が抜けて、落ち込んだ跡です。ふちと底の高さの差を測りましょう。',
      scene: landed('olympus', '17.3,-133.3,42000', '0,-24', 'map=height&show=names'), rule: () => null, read: ({ rule: { on, section } }) => ({ now: on && section ? `線の上の高低差 ${number((section.high - section.low) / 1000, 1)} km ┆ 公表値は約3 km(ESA)` : '─' }),
    },
  ],
  sources: [
    ['ESA', 'https://www.esa.int/Science_Exploration/Space_Science/Mars_Express/Olympus_Mons_-_the_caldera_in_close-up'], ['NASA(火山の比較)', 'https://science.nasa.gov/svs/earth-mars-volcano-comparisons-final-composite/'],
    ['NASA(火星の高い山)', 'https://science.nasa.gov/resource/mars-in-a-minute-how-did-mars-get-such-enormous-mountains/'], ['NASA(いちばん大きな火山)', 'https://science.nasa.gov/image-article/apod-2023-april-4-olympus-mons-largest-volcano-in-the-solar-system/'],
  ],
};

// ---- 7. 木星の重さ -----------------------------------------------------------

const ARC = 206265; // 1ラジアン(秒角)
const PULL = 6.674e-11; // 万有引力の定数(m3/kg/s2)
const LAP = 42.46; // イオが見かけの上で1周する、およその時間。間に何周したかを数えるのに使う

// その日に始まる、イオの経過の、始まりの時刻
let asked: { day: number; starts: readonly number[] } | null = null;
function transits(date: number): readonly number[] {
  const day = Math.floor(date / DAY);
  if (asked?.day !== day) asked = { day, starts: phenomenaOn('jupiter', date).filter(({ kind, event }) => kind === 'io' && event === '経過').map(({ start }) => start) };
  return asked.starts;
}
const crossed = (again: boolean) => ({ tab, date }: Probe, [first]: Marks): Read => {
  if (tab !== 'moons') return astray('太陽系の地図の「衛星」');
  const start = transits(date).find((one) => abs(one - date) < 90000);
  const now = `${moment(date)}(世界時)`;
  if (start === undefined) return { now, why: '「この日の現象」の一覧から、「イオ 経過」を選びましょう。なければ、次の日へ進めます' };
  if (again && first && start - first[0] < HOUR) return { now, why: '1回目より後の「イオ 経過」を、選びましょう' };
  return { now: `イオの経過の始まり ${now}`, values: [Math.floor(start / 60000) * 60000] };
};

// 木星の中心から、イオが離れて見える角度(秒角)
const aside = (date: number): number => {
  const { east, north } = new Sighting('jupiter', date).moon('io');
  return hypot(east, north);
};
let seen: { date: number; read: Read } | null = null;
const widest: Step['read'] = ({ tab, date }) => {
  if (tab !== 'moons') return astray('太陽系の地図の「衛星」');
  if (seen?.date === date) return seen.read;
  const [before, here, after] = [-HOUR, 0, HOUR].map((by) => aside(date + by));
  const now = `${moment(date)} ┆ ${number(here, 1)}″離れて見える`;
  const read: Read = here >= max(before, after) ? { now, values: [fix(here, 1), sharp(new Sighting('jupiter', date).far), date] }
    : { now, why: after > before ? '木星から、離れていくところです。時刻を進めましょう' : '木星へ、近づいていくところです。時刻を戻しましょう' };
  seen = { date, read };
  return read;
};

const jupiter: Lab = {
  id: 'jupiter-mass',
  kind: 'jupiter',
  title: '木星の重さを、どうやって量るのか',
  tool: '衛星の図',
  back: '惑星は、はかりに載せられません。でも、まわりを回る衛星の、1周の時間と軌道の大きさが分かれば、重さ(質量)を計算できます。地球から望遠鏡で見えるイオの動きだけで、木星を量ります。',
  guess: { ask: '木星の質量は、地球の何倍?', choices: ['約11倍', '約320倍', '約1,300倍'], right: 1 },
  idea: '衛星は、惑星の引力に引かれて回っています。引力が強いほど、同じ大きさの軌道を、速く回ります。1周の時間Tと軌道の半径aから、惑星の質量は 4π²a³ ÷ (GT²) で求められます(Gは万有引力の定数)。Tは、イオが木星の前に入ってから、次に入るまでの時間です。aは、木星からいちばん離れて見える角度と、地球からの距離で決まります。',
  steps: [
    {
      name: '経過の始まり', say: '「この日の現象」から「イオ 経過」を選ぶと、イオが木星の前に入る時刻に合います。',
      scene: { tab: 'moons', kind: 'io', date: when('2027-01-11T00:00') }, shifts: [['−1日', -DAY], ['+1日', DAY]], read: crossed(false), write: ([date]) => moment(date),
    },
    {
      name: '次の経過の始まり', say: '日付を進めて、次の「イオ 経過」を選びましょう。', scene: ([first]) => ({ tab: 'moons', kind: 'io', date: first?.[0] ?? when('2027-01-11T00:00') }), keep: true, tied: true,
      shifts: [['−1日', -DAY], ['+1日', DAY]], read: crossed(true), write: ([date]) => moment(date),
    },
    {
      name: 'いちばん離れた角度', say: '時刻を動かして、イオが木星からいちばん離れて見えるときを探しましょう。', scene: ([, second]) => ({ tab: 'moons', kind: 'io', date: second?.[0] ?? when('2027-01-12T18:34') }), keep: true,
      shifts: [['−1時間', -HOUR], ['−10分', -HOUR / 6], ['+10分', HOUR / 6], ['+1時間', HOUR]], read: widest, write: ([arc, far]) => `${number(arc, 1)}″(地球からの距離 ${distanceText(far)})`,
    },
  ],
  sample: [[when('2027-01-11T00:07')], [when('2027-01-12T18:34')], [129.4, 6.73e8, when('2027-01-13T05:30')]],
  solve([[from], [to], [arc, far]]) {
    const laps = max(1, round((to - from) / HOUR / LAP));
    const lap = fix((to - from) / HOUR / laps, 2);
    const wide = sharp((far * arc) / ARC);
    const mass = (4 * PI ** 2 * (wide * 1000) ** 3) / (PULL * (lap * 3600) ** 2);
    const earth = massOf('earth') * 1e24;
    return {
      lines: [
        ['1周の時間 T', `${moment(from)} → ${moment(to)} = ${number((to - from) / HOUR, 2)}時間${laps > 1 ? `(${laps}周)。1周は${number(lap, 2)}時間` : ''}`],
        ['軌道の半径 a', `${distanceText(far)} × ${number(arc, 1)}″ ÷ 206,265″ = ${distanceText(wide)}`],
        ['木星の質量', `4 × 3.14² × (${power(wide * 1000)} m)³ ÷ (6.674×10⁻¹¹ × (${number(lap * 3600)} 秒)²) = ${power(mass)} kg`],
        ['地球と比べると', `${power(mass)} ÷ ${power(earth)} = ${number(mass / earth)}倍`],
      ],
      checks: [
        { name: 'イオの軌道の半径', mine: wide, text: distanceText(wide), book: 422000, known: '42.2万 km', from: 'NASA(イオ)', fair: 0.03 },
        { name: '木星の質量', mine: mass, text: `${power(mass)} kg`, book: massOf('jupiter') * 1e24, known: `${power(massOf('jupiter') * 1e24)} kg`, from: 'NASA/JPL の天体暦(「比較」の表)', fair: 0.06 },
      ],
    };
  },
  found: '木星の質量は地球の約318倍で、ほかの7つの惑星を全部合わせた重さの、約2.5倍もあります。衛星のある惑星なら、どれも同じ方法で量れます。遠くの星の重さも、2つの星が回り合う動きから、同じ考え方で求められます。',
  rough: '質量には、軌道の半径が3乗で効くので、角度を1%読み違えると、3%ずれます。時間は正確に測れるので、ずれの多くは角度から来ます。「いちばん離れたとき」の前後1時間は、角度がほとんど変わりません。',
  based: 'イオの位置は、実際の観測に合わせて作られた、NASA/JPL の天体暦から計算しています。比べる木星の質量も、天体暦の値です。確かめられるのは、衛星の動きから質量が決まるしくみです。望遠鏡で写真を撮れば、同じ方法で、本当に量れます。',
  more: [
    {
      name: 'タイタンで、土星の重さを', say: '土星の衛星タイタンは、約16日で1周します。いちばん離れた角度と距離から、土星の質量を求めましょう。',
      scene: { tab: 'moons', kind: 'titan', date: when('2027-01-10T00:00') }, shifts: DAYS,
      read({ date, tab }) {
        if (tab !== 'moons') return astray('太陽系の地図の「衛星」');
        const sighting = new Sighting('saturn', date);
        const { east, north } = sighting.moon('titan');
        return { now: `${dayText(date)} ┆ ${number(hypot(east, north), 1)}″離れて見える ┆ 地球から ${distanceText(sighting.far)}` };
      },
    },
  ],
  sources: [['NASA(イオ)', 'https://science.nasa.gov/jupiter/jupiter-moons/io/facts/'], ['NASA(木星)', 'https://science.nasa.gov/jupiter/']],
};

// ---- 8. 土星の輪のすき間 -------------------------------------------------------

const GAP = 'カッシーニの間隙';
const RING = above('saturn', -25.019, -100, 67340, when('2027-01-10T00:00')).link!.replace('look=0,-90', 'look=0,-25');

// 輪の名前が変わる所。inner なら、すき間の内側のふち
const edge = (inner: boolean) => ({ here, ring }: Probe): Read => {
  if (here !== 'saturn') return astray('土星の輪');
  if (!ring) return { now: '─', why: '照準を、輪の上に合わせましょう' };
  const km = round(ring.km / 100) * 100;
  const now = `${ring.name} ┆ 土星の中心から ${number(km)} km`;
  const off = km - (inner ? 117600 : 122100);
  if (abs(off) <= 400) return { now, values: [km] };
  const [near, far] = inner ? ['B環', GAP] : [GAP, 'A環'];
  return { now, why: off < 0 ? (ring.name === near ? `まだ${near}の中です。外側へ動かしましょう` : '内側すぎます。外側へ動かしましょう') : ring.name === far ? `もう${far}の中です。内側へ動かしましょう` : '外側すぎます。内側へ動かしましょう' };
};
const edgeText = ([km]: Values): string => `土星の中心から ${number(km)} km`;

const saturn: Lab = {
  id: 'saturn-gap',
  kind: 'saturn',
  title: '土星の輪のすき間は、なぜそこにあるのか',
  tool: '照準の読み取り',
  back: '土星の輪には、「カッシーニの間隙(かんげき)」という、幅の広い暗いすき間があります。すき間のふちが、土星の中心から何kmの所にあるかを測り、輪の外を回る衛星ミマスの動きと比べます。',
  guess: { ask: 'すき間の内側のふちを決めているのは?', choices: ['輪の中を回る、小さな月', '輪の外を回る、衛星ミマスの引力', '土星の磁場'], right: 1 },
  idea: '輪は、それぞれに土星を回る、無数の氷の粒です。内側の粒ほど、速く回ります。粒の1周と衛星の1周が、ちょうど2対1のような簡単な比になる所では、粒は、いつも同じ場所で衛星に引かれます。ブランコを、揺れに合わせて押すのと同じで、小さな引力でも、積み重なって効きます。これを「共鳴」といいます。1周の時間の比は、中心からの距離の比の1.5乗です(ケプラーの第3法則)。',
  steps: [
    { name: 'すき間の内側のふち', say: '{ドラッグして|なぞって}、「B環」から「カッシーニの間隙」に変わる所に、照準を合わせます。', scene: { link: RING }, read: edge(true), write: edgeText },
    { name: 'すき間の外側のふち', say: '外側へ動かして、「カッシーニの間隙」から「A環」に変わる所に、照準を合わせます。', scene: { link: RING }, keep: true, read: edge(false), write: edgeText },
  ],
  sample: [[117600], [122100]],
  solve([[inner], [outer]]) {
    const mimas = round(orbitOf('mimas') / 100) * 100;
    const laps = fix((mimas / inner) ** 1.5, 2);
    return {
      lines: [
        ['すき間の幅', `${number(outer)} − ${number(inner)} = ${number(outer - inner)} km`],
        ['ミマスの1周は、粒の何周分か', `(${number(mimas)} ÷ ${number(inner)})の1.5乗 = ${number(laps, 2)}(ミマスは、土星の中心から${number(mimas)} km)`],
      ],
      checks: [
        { name: '内側のふちの位置', mine: inner, text: `${number(inner)} km`, book: 117568, known: '117,568 km(B環の外のふち)', from: '土星の輪の研究(2009年)', fair: 0.005 },
        { name: 'すき間の幅', mine: outer - inner, text: `${number(outer - inner)} km`, book: 4700, known: '4,700 km', from: 'NASA(土星)', fair: 0.2 },
        { name: 'ミマスと粒の、1周の比', mine: laps, text: `${number(laps, 2)}対1`, book: 2, known: '2対1', from: '土星の輪の研究(2009年)', fair: 0.02 },
      ],
    };
  },
  found: 'すき間の内側のふち(B環の外のふち)の粒は、ミマスが1周する間に、ちょうど2周します。いつも同じ場所でミマスに引かれるので、粒は、そこから外へ広がれません。土星の輪の中で、いちばん強い共鳴です。引かれた跡も残っていて、ふちはきれいな円ではなく、約75 kmゆがんだ、楕円に近い形です。ここで分かるのは、内側のふちの位置の訳です。すき間がなぜこの幅なのかは、これだけでは説明できません。',
  rough: '照準を1目盛り動かすと、輪の上では100 kmほど動きます。輪の名前が変わる所は、この図では100 kmごとに分けてあります。',
  based: '輪のふちの位置は、ハッブル宇宙望遠鏡の2018年の写真で、輪の濃さが急に変わる所を、100 km刻みで読んだ値です。ミマスの軌道は、天体暦の値です。',
  more: [
    {
      name: 'A環の外のふち', say: '輪の外のふちに照準を合わせ、そこの粒が何時間で土星を1周するか、ミマスの22.6時間から計算しましょう。',
      scene: { link: RING }, read: ({ ring }) => ({ now: ring ? `${ring.name} ┆ 土星の中心から ${number(round(ring.km / 100) * 100)} km` : '─' }),
    },
  ],
  sources: [['土星の輪の研究(2009年)', 'https://arxiv.org/pdf/0912.3489'], ['NASA(土星)', 'https://science.nasa.gov/saturn/facts/']],
};

// ---- 9. 天王星の日光 ----------------------------------------------------------

const PLACES = [['uranus', true], ['uranus', false], ['earth', true], ['earth', false]] as const;
const yearlyAt = (kind: PlanetKind, pole: boolean) => ({ tab, year }: Probe): Read => {
  const { name } = BODIES[kind];
  if (tab !== 'season' || year?.kind !== kind) return astray(`太陽系の地図の「季節」の、${name}の図`);
  const now = `${name} ${year.lat ? `${year.lat > 0 ? '北緯' : '南緯'}${number(abs(year.lat))}°` : '赤道'} ┆ 1年の平均 ${three(year.mean)} W/m²`;
  if (pole ? abs(year.lat) >= 85 : abs(year.lat) <= 3) return { now, values: [sharp(year.mean), year.lat] };
  return { now, why: pole ? '色の図の、いちばん上の端(北極、90°)を選びましょう' : '色の図の、真ん中の高さ(赤道、0°)を選びましょう' };
};

// 円い軌道とみなしたときの、1年の平均の日光の、極と赤道の比。tilt は軸の傾き(度)
export function polesShare(tilt: number): number {
  const k = sin(tilt * RAD) ** 2;
  let sum = 0;
  for (let i = 0; i < 400; i++) sum += Math.sqrt(1 - k * sin(((i + 0.5) * PI) / 800) ** 2); // 楕円の長さの積分
  return (PI * Math.sqrt(k)) / 2 / ((sum * PI) / 800);
}

const uranus: Lab = {
  id: 'uranus-sun',
  kind: 'uranus',
  title: '天王星で日光を多く受けるのは、極か、赤道か',
  tool: '季節の図',
  back: '地球では、赤道が暑く、極が寒いのが当たり前です。でも、自転の軸が横倒しの天王星では、どうでしょうか。1年(約84年)を通した平均で、極と赤道が受ける日光を読み比べます。',
  guess: { ask: '天王星で、1年の平均の日光が多いのは?', choices: ['赤道', '極', 'どちらも同じ'], right: 1 },
  idea: '色の図は、縦が緯度、横が1年です。どこかを選ぶと、その緯度での「1年の平均」が、図の下に出ます。軸の傾きが大きいほど、極の夏には太陽が高く昇り、何年も沈みません。そのかわり、冬には何年も昇りません。差し引きでどちらが多いかを、数字で確かめます。',
  steps: PLACES.map(([kind, pole], i) => ({
    name: `${BODIES[kind].name}の${pole ? '極' : '赤道'}`,
    say: pole ? `${BODIES[kind].name}の色の図で、いちばん上の端(北極)を{クリックして|たたいて}、1年の平均を記録します。` : '同じ図の、真ん中の高さ(赤道)を選びます。',
    scene: { tab: 'season', kind }, keep: i % 2 === 1,
    read: yearlyAt(kind, pole), write: ([mean]) => `1年の平均 ${three(mean)} W/m²`,
  })),
  sample: [[1.17, 90], [0.77, 0], [172, 90], [416, 0]],
  solve([[pole], [belt], [ours], [middle]]) {
    const [side, home] = [fix(pole / belt, 2), fix(ours / middle, 2)];
    return {
      lines: [
        ['天王星(傾き 97.8°)', `極 ${three(pole)} ÷ 赤道 ${three(belt)} = ${number(side, 2)}倍`],
        ['地球(傾き 23.4°)', `極 ${three(ours)} ÷ 赤道 ${three(middle)} = ${number(home, 2)}倍`],
      ],
      checks: [
        { name: '天王星の、極 ÷ 赤道', mine: side, text: number(side, 2), book: fix(polesShare(97.77), 2), known: number(polesShare(97.77), 2), from: '円い軌道とみなした計算(下の図の線)', fair: 0.05 },
        { name: '地球の、極 ÷ 赤道', mine: home, text: number(home, 2), book: fix(polesShare(23.44), 2), known: number(polesShare(23.44), 2), from: '円い軌道とみなした計算(下の図の線)', fair: 0.05 },
      ],
    };
  },
  found: '軸の傾きが約55°より大きい惑星では、1年の平均の日光は、赤道より極のほうが多くなります。天王星の傾きは97.8°なので、極が赤道の約1.5倍です。ただし、いつも明るいわけではありません。極では、21年も続く冬の間、太陽がまったく昇りません。平均だけでなく、移り変わりも見ることが大切です。',
  rough: '極や赤道から数度ずれても、平均はあまり変わりません。日光は大気の上での値で、雲がはね返す分は入れていません。天王星の極が、実際に赤道より暖かいとは限りません。',
  based: '日光の量は、観測した値ではなく、惑星の位置(NASA/JPL の天体暦)と、自転の軸の向き(国際天文学連合の値)から計算した値です。',
  more: [
    {
      name: '火星なら?', say: '火星の傾きは25.2°です。極は赤道の何倍の日光を受けるか、グラフから予想して、確かめましょう。', scene: { tab: 'season', kind: 'mars' },
      read: ({ tab, year }) => (tab === 'season' && year?.kind === 'mars' ? { now: `緯度 ${number(year.lat)}° ┆ 1年の平均 ${three(year.mean)} W/m²` } : astray('太陽系の地図の「季節」の、火星の図')),
    },
  ],
  sources: [['軸の傾きと気候の研究(2014年)', 'https://arxiv.org/pdf/1401.5323'], ['NASA(天王星)', 'https://science.nasa.gov/uranus/facts/']],
};

// ---- 10. 海王星の熱 -----------------------------------------------------------

const level = (kind: PlanetKind) => ({ here, air }: Probe): Read => {
  const { name } = BODIES[kind];
  if (here !== kind || air?.zone !== kind) return astray(`${name}の空`);
  const cold = fix(air.celsius, 1);
  const now = `気圧 ${number(air.hpa)} hPa ┆ 気温 ${number(cold, 1)}℃`;
  if (abs(air.hpa - 1000) <= 50) return { now, values: [cold, round(air.hpa)] };
  return { now, why: air.hpa < 1000 ? '気圧が低すぎます。{Fキー|「下降」のボタン}で、降りましょう' : '気圧が高すぎます。{Rキー|「上昇」のボタン}で、昇りましょう' };
};
const levelText = ([cold, hpa]: Values): string => `${number(cold, 1)}℃(${number(hpa)} hPa)`;
const airHere: Step['read'] = ({ air }) => ({ now: air && air.zone !== 'space' ? `気圧 ${number(air.hpa)} hPa ┆ 気温 ${number(air.celsius, 1)}℃` : '─' });
const down = '{Fキー|「下降」のボタン}で降りて、気圧が1,000 hPa(950〜1,050)になる所の気温を記録します。';

const neptune: Lab = {
  id: 'neptune-heat',
  kind: 'neptune',
  title: '海王星を温めているのは、太陽だけか',
  tool: '惑星の表と、計器',
  back: '海王星は、天王星の1.5倍も太陽から遠く、届く日光は半分もありません。それなら、天王星よりずっと冷たいはずです。同じ気圧の高さで気温を測って、確かめます。',
  guess: { ask: '気圧1,000 hPaの高さの気温は、天王星と比べて海王星が?', choices: ['約50℃低い', '約15℃低い', '約5℃低い', '高い'], right: 2 },
  idea: '受ける光と、出す赤外線がつり合っているなら、絶対温度(℃に273を足した値)は、光の強さの4乗根に比例します。届く光から計算した温度より、実際のほうが高ければ、足りない分の熱は、惑星の中から出ていることになります。',
  steps: [
    {
      name: '太陽からの距離', say: '天王星と海王星の、太陽からの距離を記録します。', scene: { tab: 'now', kind: 'neptune', date: when('2027-01-10T00:00') },
      read: distances(['uranus', 'neptune'], 2), write: farText(['uranus', 'neptune'], 2),
    },
    { name: '天王星の気温', say: down, scene: landed('uranus', '46,0,4000', '0,-15'), read: level('uranus'), write: levelText },
    { name: '海王星の気温', say: down, scene: landed('neptune', '38,-33,4000', '0,-15'), read: level('neptune'), write: levelText },
  ],
  sample: [[19.42, 29.88], [-196.6, 1000], [-201.4, 1000]],
  solve([[near, far], [warm], [cold]]) {
    const light = fix((near / far) ** 2, 2);
    const root = fix(light ** 0.25, 3);
    const [uranus1, neptune1] = [fix(kelvin(warm), 1), fix(kelvin(cold), 1)];
    const alone = fix(uranus1 * root, 1);
    const ratio = fix((neptune1 / alone) ** 4, 1);
    const again = fix((59.3 / (59.1 * root)) ** 4, 1);
    return {
      lines: [
        ['海王星に届く光', `(${number(near, 2)} ÷ ${number(far, 2)})² = 天王星の${number(light, 2)}倍`],
        ['光だけで決まるなら', `${number(uranus1, 1)} K × (${number(light, 2)}の4乗根 = ${number(root, 3)}) = ${number(alone, 1)} K(${celsius(alone)})`],
        ['実際の気温', `${number(cold, 1)}℃ = ${number(neptune1, 1)} K。計算より${number(neptune1 - alone, 1)}℃高い`],
        ['出す熱は、受ける光の何倍か', `(${number(neptune1, 1)} ÷ ${number(alone, 1)})⁴ = ${number(ratio, 1)}倍`],
        ['惑星全体の温度で計算し直すと', `(59.3 ÷ (59.1 × ${number(root, 3)}))⁴ = ${number(again, 1)}倍。宇宙へ出る赤外線の量から決めた温度(実効温度)で、天王星が59.1 K、海王星が59.3 K`],
      ],
      checks: [
        {
          name: '海王星が出す熱 ÷ 受ける光', mine: ratio, text: `${number(ratio, 1)}倍`, book: [2.33, 2.89], known: '2.61 ± 0.28倍', from: '天王星の熱の研究(2025年)', fair: 0.05,
          say: 'この差は、測り方の粗さではなく、考え方の限りです。熱を宇宙へ出しているのは、1,000 hPaよりも上の、もっと冷たい所だからです。宇宙へ出る熱から決めた温度で計算し直すと、2.4倍になり、合います。',
        },
      ],
    };
  },
  found: '海王星は、太陽から受ける光の2.6倍ほどの熱を出しています。惑星ができたときの熱が、まだ中に残っているからです。木星は約2.1倍、土星は約2.4倍で、やはり中から温められています。ところが、大きさのよく似た天王星は、1.15倍ほどしか出していません。大昔の大きな衝突の違いや、熱を閉じこめる層など、いくつもの説がありますが、答えはまだ出ていません。',
  rough: '気温の記録は、2℃ほどの幅で不確かです。天王星が自分で熱を出していないとみなしているので、答えは少し小さめに出ます。',
  based: '気温は、探査機ボイジャー2号の電波が、1986年に天王星、1989年に海王星の大気を通り抜けた記録から求められた値です。測られたのは、どちらも1回、1つの緯度のあたりだけです。',
  more: [
    {
      name: 'もっと高い所で(海王星)', say: '気圧500 hPaの所の気温を読みましょう。次の天王星の値と合わせて計算し直すと、答えは2.6倍に近づくでしょうか。', scene: landed('neptune', '38,-33,20000', '0,-10'), read: airHere,
    },
    { name: 'もっと高い所で(天王星)', say: '同じように、気圧500 hPaの所の気温を読みましょう。', scene: landed('uranus', '46,0,26000', '0,-10'), read: airHere },
  ],
  sources: [['天王星の熱の研究(2025年)', 'https://arxiv.org/pdf/2502.18971'], ['天王星と海王星の研究のまとめ(2019年)', 'https://arxiv.org/pdf/1909.04891'], ['NASA(海王星)', 'https://science.nasa.gov/neptune/neptune-facts/']],
};

export const LABS: readonly Lab[] = [mercury, venus, earthSize, earthPole, moon, mars, jupiter, saturn, uranus, neptune];

// ---- 記録 -----------------------------------------------------------------

// 1つの実習の記録。予想の番号と、手順ごとの値と、書きとめた言葉
export interface Note {
  guess: number | null;
  marks: (Values | null)[];
  memo: string;
}
const KEY = 'cosmoliner-labs';
const LONGEST = 2000; // 書きとめられる字数

// 記録は、このブラウザの中にだけ残す。使えないブラウザでは、ページを閉じるまで覚えておく
export class Notebook {
  private readonly notes = new Map<string, Note>();

  constructor() {
    let kept: unknown = null;
    try {
      kept = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    } catch { /* 読めない記録は、使わない */ }
    for (const { id, steps, guess } of LABS) {
      const old = (kept as Record<string, Partial<Note>> | null)?.[id];
      const marks: unknown[] = Array.isArray(old?.marks) ? old.marks : [];
      this.notes.set(id, {
        guess: Number.isInteger(old?.guess) && guess.choices[old!.guess!] !== undefined ? old!.guess! : null,
        marks: steps.map((_, i) => {
          const values = marks[i];
          return Array.isArray(values) && values.length > 0 && values.length < 8 && values.every(Number.isFinite) ? values as Values : null;
        }),
        memo: typeof old?.memo === 'string' ? old.memo.slice(0, LONGEST) : '',
      });
    }
  }

  of({ id }: Lab): Note {
    return this.notes.get(id)!;
  }

  // 記録を書き換えて、残す
  change(lab: Lab, with_: Partial<Note>): void {
    const note = Object.assign(this.of(lab), with_);
    note.memo = note.memo.slice(0, LONGEST);
    try {
      localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(this.notes)));
    } catch { /* 残せないブラウザ */ }
  }

  // 手順 i の値を記録する。これをもとに測る、次の手順の記録は消す
  record(lab: Lab, i: number, values: Values): void {
    const marks = [...this.of(lab).marks];
    marks[i] = values;
    if (lab.steps[i + 1]?.tied) marks[i + 1] = null;
    this.change(lab, { marks });
  }

  // すべての手順を測り終えていれば、その値。まだなら null
  full(lab: Lab): Values[] | null {
    const { marks } = this.of(lab);
    return marks.every((values) => values !== null) ? marks as Values[] : null;
  }
}
