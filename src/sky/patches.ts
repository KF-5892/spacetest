import { mapUrl } from '../world/mapped';
import { isCounted } from './craters';
import type { Counted, SourceKey } from './craters';

// ============================================================
// クレーターを数える、8つの区画(FR-87)
//  - 写真と高さの図は tools/planets/patches.py で作る。真ん中の場所・1辺・画素の数は、そちらと同じ値にする
//  - 公表されている値には、論文や地質図の本文で確かめた物だけを使う。確認の度合いは、docs/06 の4.23にまとめてある
//  - 見本の印(public/planets/count/examples.json)は、このアプリを作るときに付けた物で、研究者の答えではない。写真と高さの図を見て付け、
//    円は、ふちの明暗に計算で合わせて、別の写真か標高でも測り直してある(docs/06 の5.17)。
//    並びは [東へ何 km, 北へ何 km, 直径 km, 数えない理由]。理由は、1が二次クレーターの疑い、2が上にかぶさった溶岩より古い物
// ============================================================

// 公表されている値。dot は、図に置く [直径, 100万 km² あたりの個数, 誤差]。
// age は、見積もった年齢と比べる幅(10億年)。buried は、溶岩に埋もれた古い物(数えない印)も入れて比べるとき
export interface Known {
  what: string;
  text: string;
  from: SourceKey;
  dot?: readonly [d: number, density: number, error: number];
  age?: readonly [low: number, high: number];
  buried?: boolean;
}
export interface Patch {
  id: string;     // リンクに使う。写真のファイルの名前
  at: Counted;
  name: string;
  latin?: string; // 国際天文学連合の名前
  title: string;
  lat: number;
  lon: number;
  side: number;   // 数える枠の1辺(km)
  px: number;     // 写真の1辺の画素の数。枠の外に、1辺の6%ずつ余白がある。高さの図は、1,400画素まで
  sizes: readonly number[]; // 選べる、数える大きさの下限(km)
  relief: boolean; // 高さの図があるか
  back: string;   // どんな所か
  look: string;   // 数えるときに気をつけること
  known: readonly Known[];
  found: string;  // 答え合わせのあとに読む、分かること
}
export const MARGIN = 0.06;

const dense = (d: number, density: number, error: number, from: SourceKey, more = ''): Known =>
  ({ what: `${d} km 以上の密度${more}`, text: `${density.toLocaleString('ja-JP')} ± ${error}`, from, dot: [d, density, error] });
const average = (d: number, density: number): Known => ({ what: `同じ単元の平均、${d} km 以上`, text: density.toLocaleString('ja-JP'), from: 'mars', dot: [d, density, 0] });

export const PATCHES: readonly Patch[] = [
  {
    id: 'change5', at: 'moon', name: '嵐の大洋の北', latin: 'Oceanus Procellarum', title: '嫦娥5号が降りた、溶岩の平原', lat: 43.06, lon: -52, side: 100, px: 1120, sizes: [1, 1.5, 2], relief: true,
    back: 'クレーターの少ない、なめらかな溶岩の平原です。2020年に、中国の嫦娥5号が降りて、岩を持ち帰りました。それまでは、クレーターの数だけが、年齢の手がかりでした。',
    look: '直径1 km は、写真の上では10画素ほどの、小さな円です。「マスごとに見る」で、少しずつ大きく写して探すと、見落としが減ります。曲がりくねった溝は、クレーターではありません。',
    known: [{ what: '持ち帰った岩の年齢', text: '20.3億年(±400万年)', from: 'review', age: [2.026, 2.034] }, dense(1, 1440, 120, 'review')],
    found: 'この区画にある、直径1 km より大きいクレーターは、十数個から20個ほどです。数が少ないので、見積もりの幅は、何億年もあります。研究では、もっと細かい写真で、小さいクレーターを百個より多く数えて、幅をせばめています。岩の年齢が分かったことで、ここは、「何個あれば何億年か」という式の、新しい目盛りになりました。',
  },
  {
    id: 'apollo11', at: 'moon', name: '静かの海', latin: 'Mare Tranquillitatis', title: 'アポロ11号が降りた、溶岩の海', lat: 0.67, lon: 23.47, side: 100, px: 1120, sizes: [1, 1.5, 2], relief: true,
    back: '1969年に、人が初めて月に降りた海です。持ち帰った岩の年齢と、まわりのクレーターの数は、「何個あれば何億年か」という式を決める、目盛りの一つになりました。',
    look: 'ふちを触れ合わせて、一列に並ぶクレーターがあります。大きな衝突で飛び散った岩が、並んで落ちた跡(二次クレーター)の疑いがあるので、「数えない印」にします。',
    known: [{ what: '持ち帰った岩の年齢', text: '35.8億年(±900万年)', from: 'review', age: [3.571, 3.589] }, dense(1, 6470, 496, 'apollo', '(2020年の研究)'), dense(1, 3320, 140, 'review', '(2023年の研究)')],
    found: '同じ着陸地でも、研究によって、密度が約2倍も違います。どの範囲を選び、二次クレーターをどう除いたかで、変わるためです。Werner ほか 2023 の式は、少ないほうの密度に合わせて決めてあるので、多めに数える数え方のまま当てはめると、岩より古い年齢が出ます。式は、数え方と組にして使う物です。',
  },
  {
    id: 'farside', at: 'moon', name: '月の裏側の高地', title: 'クレーターで埋まった、古い土地', lat: 5, lon: 160, side: 500, px: 1400, sizes: [20, 30, 50], relief: true,
    back: '地球からは見えない、月の裏側です。溶岩の海がほとんどないので、40億年より前からの衝突の跡が、重なり合って残っています。',
    look: 'くずれて浅くなったクレーターは、写真だけでは見落とします。「高さの図」に切り替えると、丸いくぼみとして見つかります。円は、平らな底のふちではなく、その外側の、まわりより高い所に合わせます。',
    known: [{ what: 'いちばん古い高地の年齢(岩による)', text: '44.6億年(±4,000万年)', from: 'review', age: [4.42, 4.5] }, { what: '高地の、20 km 以上の密度', text: '140〜258', from: 'highlands', dot: [20, 199, 59] }],
    found: '新しいクレーターは、前からあったクレーターを壊しながらできます。そのため、古い土地では、ある数から先は、ほとんど増えなくなります(飽和)。2024年の研究は、いちばん古い土地では、直径20 km 以上のクレーターの、最大で5分の3が、すでに消えたと見積もりました。ここで求まる年齢は、「少なくとも、これくらいは古い」という目安です。ほとんどくずれた物を、どこまで数えるかでも、数は大きく変わります。',
  },
  {
    id: 'caloris', at: 'mercury', name: 'カロリス盆地の中', latin: 'Caloris Planitia', title: '巨大な盆地を埋めた平原', lat: 33.6, lon: 159.1, side: 500, px: 1400, sizes: [10, 15, 20], relief: false,
    back: 'カロリス盆地は、長いほうの差し渡しが1,525 km もある、巨大な衝突の跡です。中は、溶岩とみられる平原で埋まっています。',
    look: '直径10 km は、写真の上では25画素ほどです。影で半分しか見えない物は、残りのふちを思い描いて、円を付けます。放射状に集まる細い溝は、クレーターではありません。',
    known: [dense(10, 95, 7, 'basins'), dense(20, 29, 4, 'basins'), { what: '盆地ができた年代(3つの決め方)', text: '31億・37億・39億年前', from: 'basins', age: [3.1, 3.9] }],
    found: '水星の岩は、まだ持ち帰られていません。そこで、月の式を水星に当てはめるか、水星に来る小天体の数と速さを計算し直すかします。同じ個数からでも、2つの式の答えは、10億年以上も違うことがあります。一方、密度は、式によりません。どちらの土地が古いかという順番は、密度だけで決められます。',
  },
  {
    id: 'tolstoj', at: 'mercury', name: 'トルストイ盆地の南', title: '盆地から飛び散った物と、平原', lat: -28, lon: -164, side: 500, px: 1400, sizes: [20, 30, 50], relief: false,
    back: '大きな衝突でできた、トルストイ盆地の南側です。地質図では、およそ半分が、盆地から飛び散った物です。残りは、あとから広がったなめらかな平原と、新旧のクレーターです。左下の明るいクレーターの名前は、俳人の芭蕉です。',
    look: '大きいクレーターから順に、印を付けます。重なり合った物や、くずれた物は、ふちの半分ほどをたどれれば、数えます。',
    known: [dense(20, 93, 15, 'basins', '(盆地から飛び散った物の上)'), { what: '盆地ができた年代(3つの決め方)', text: '37億・39億・39億〜40億年前', from: 'basins', age: [3.7, 4] }, { what: 'カロリス盆地の中の、20 km 以上の密度', text: '29 ± 4', from: 'basins' }],
    found: '公表値で比べると、直径20 km 以上のクレーターの密度は、カロリス盆地の中の約3倍です。たくさんあるほうが、長い間、衝突にさらされてきた土地です。水星の時代は、この2つの盆地ができた時を、区切りにしています。見本の印は、公表値より多くなっています。公表値は、盆地から飛び散った物の上だけを数えた物で、見本は、枠の中にある物を、くずれた古い物まで数えたためです。密度を比べるときは、何の上を、どこまで数えたかを確かめます。',
  },
  {
    id: 'elysium', at: 'mars', name: 'エリシウム平原', latin: 'Elysium Planitia', title: '割れ目からあふれた溶岩', lat: 5.41, lon: 177.26, side: 200, px: 2240, sizes: [1, 2, 5], relief: true,
    back: '割れ目からあふれ出た溶岩が、広く平らにおおった平原です。溶岩の上に、古い地形が、ところどころ頭を出しています。',
    look: '溶岩の上で、直径1 km 以上のクレーターを探します。輪の形に頭を出しているのは、溶岩に埋もれた、古いクレーターです。これは「数えない印」にします。小さな丘と取り違えないように、影を見ます。この写真では、左が暗く、右が明るい物が、くぼみです。',
    known: [{ what: '溶岩の年齢', text: '1,400万年(±200万年)', from: 'mars', age: [0.012, 0.016] }, { what: '下にある、古い地面の年齢', text: '33.7億年(18.7億〜35.5億年)', from: 'mars', age: [1.87, 3.55], buried: true }],
    found: '溶岩の上には、1 km 以上のクレーターが、見つかりません。いちばん大きい物でも、0.7 km ほどです。このとき分かるのは、「これより若い」という上限だけです。火星の地質図の研究では、もっと細かい写真で、小さいクレーターを数えて、1,400万年と見積もりました。頭を出したクレーターからは、溶岩の下にある、古い地面の年齢が分かります。小さい物ほど溶岩に埋もれているので、大きい物だけで見積もります。',
  },
  {
    id: 'hesperia', at: 'mars', name: 'ヘスペリア高原', latin: 'Hesperia Planum', title: '時代の名のもとになった平原', lat: -28.26, lon: 117.54, side: 200, px: 1400, sizes: [2, 3, 5], relief: true,
    back: '火星の時代の一つ、「ヘスペリア代」の名のもとになった土地です。古い溶岩の平原で、しわのような尾根が走っています。',
    look: '見落としやすいのは、ふちの低い、小さなクレーターです。「高さの図」と見くらべながら、印を付けます。ほとんど溶岩に埋まった、円い跡は、溶岩よりも古い物なので、「数えない印」にします。',
    known: [{ what: 'この場所の年齢', text: '36.5億年(36億〜36.9億年)', from: 'mars', age: [3.6, 3.69] }, { what: '小さいクレーターから求めた年齢', text: '30.1億年(29.6億〜30.6億年)', from: 'mars' }, average(2, 820), average(5, 247)],
    found: '数える大きさの下限を変えても、年齢は、あまり変わりません。溶岩が広がったあと、大きなクレーターは、そのまま残ってきたということです。研究では、さらに小さいクレーターから、30.1億年という年齢も出ています。小さいクレーターだけを消すような出来事が、あとから起きたとみられます。',
  },
  {
    id: 'tyrrhena', at: 'mars', name: 'ティレナ大陸', latin: 'Tyrrhena Terra', title: '火星でいちばん古い高地', lat: -15, lon: 82.75, side: 200, px: 1400, sizes: [2, 5, 16], relief: true,
    back: 'クレーターの多い、火星の南の高地です。地質図では、いちばん古い時代(前期ノアキス代)の土地です。',
    look: '数える大きさの下限を、2 km、5 km、16 km と変えて、年齢がどう変わるかを見ます。大きなクレーターの中にある、小さなクレーターも数えます。',
    known: [{ what: 'この場所の年齢', text: '39.9億年(39.5億〜40.2億年)', from: 'mars', age: [3.95, 4.02] }, { what: '小さいクレーターから求めた年齢', text: '35億年(34.7億〜35.2億年)', from: 'mars' }, average(2, 1482), average(5, 665), average(16, 249)],
    found: '小さいクレーターまで入れるほど、若い年齢が出ます。あとの時代に、水や風や溶岩が、小さいクレーターから先に、消したり埋めたりしたためです。土地ができた年代に近いのは、大きいクレーターから求めた、古いほうの年齢です。研究でも、同じ場所から、2つの年齢が読み取られています。',
  },
];

// ------------------------------------------------------------
// 数える所。用意した8つの区画か、地図の上で選んだ所
// ------------------------------------------------------------
export interface Area {
  key: string;  // リンクと、記録に使う名前。'tyrrhena' か、'mars,-15.00,82.62,500'
  at: Counted;
  lat: number;
  lon: number;
  side: number;
  sizes: readonly number[];
  relief: boolean;
  patch: Patch | null;
}
export const SIDES = [500, 1000] as const; // 好きな所での、枠の1辺(km)
const turn = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

// 好きな所の写真は、惑星の上に重ねている細かい地図から作る。1画素は、月で0.7 km、水星で0.9 km、火星で1.3 km ほどなので、その十数倍より大きい物だけを数える
export function freeArea(at: Counted, lat: number, lon: number, side: number): Area {
  const spot = { lat: Math.max(-90, Math.min(90, lat)), lon: turn(lon) };
  const wide = SIDES.find((one) => one === side) ?? SIDES[0];
  return {
    key: [at, spot.lat.toFixed(2), spot.lon.toFixed(2), wide].join(), at, ...spot, side: wide,
    sizes: at === 'mars' ? [16, 20, 30] : wide > SIDES[0] ? [20, 30, 50] : [10, 20, 30], relief: at !== 'mercury', patch: null,
  };
}
// リンクの言葉から。読めなければ null
export function areaFrom(key: string): Area | null {
  const patch = PATCHES.find(({ id }) => id === key);
  if (patch) return { key, patch, at: patch.at, lat: patch.lat, lon: patch.lon, side: patch.side, sizes: patch.sizes, relief: patch.relief };
  const [at, ...rest] = key.split(',');
  const [lat, lon, side = 0] = rest.map(Number);
  return isCounted(at as Counted) && [lat, lon].every(Number.isFinite) ? freeArea(at as Counted, lat, lon, side) : null;
}

// 平らな図(ランベルト正積方位図法。どこでも、面積の比が変わらない)の、真ん中から東へ x km、北へ y km の所の、緯度と東経(度)
export const RADII: Readonly<Record<Counted, number>> = { moon: 1737.4, mercury: 2439.4, mars: 3396.19 };
export function spotOn({ at, lat, lon }: Pick<Area, 'at' | 'lat' | 'lon'>, x: number, y: number): { lat: number; lon: number } {
  const [far, deg] = [Math.hypot(x, y) || 1e-9, Math.PI / 180];
  const c = 2 * Math.asin(Math.min(1, far / (2 * RADII[at])));
  const [sin, cos, sin0, cos0] = [Math.sin(c), Math.cos(c), Math.sin(lat * deg), Math.cos(lat * deg)];
  return {
    lat: Math.asin(Math.max(-1, Math.min(1, cos * sin0 + (y * sin * cos0) / far))) / deg,
    lon: turn(lon + Math.atan2(x * sin, far * cos0 * cos - y * sin0 * sin) / deg),
  };
}

// ------------------------------------------------------------
// 印
// ------------------------------------------------------------
export type Mark = readonly [x: number, y: number, d: number, skip?: number];
export const photoUrl = (id: string, relief: boolean): string => mapUrl(`count/${id}${relief ? '-relief' : ''}.webp`);

// 印どうしを突き合わせる。同じ物とみなすのは、真ん中のずれが直径の半分より小さく、大きさの違いが1.5倍までのとき。
// smallest より大きい物について、見本と合った数、見落とした物、見本にない印の数、見本で数えない印にした物の数を返す
export function matchUp(mine: readonly Mark[], theirs: readonly Mark[], smallest: number): { found: number; lost: Mark[]; extra: number; doubted: number } {
  const free = new Set(mine);
  const pairs = new Map<Mark, Mark>();
  for (const one of [...theirs].sort((a, b) => b[2] - a[2])) {
    let [best, least] = [null as Mark | null, 1];
    for (const mark of free) {
      const off = Math.hypot(mark[0] - one[0], mark[1] - one[1]) / (0.5 * one[2]) + Math.abs(Math.log(mark[2] / one[2])) / Math.log(1.5);
      if (Math.hypot(mark[0] - one[0], mark[1] - one[1]) < 0.5 * one[2] && Math.abs(Math.log(mark[2] / one[2])) < Math.log(1.5) && (!best || off < least)) [best, least] = [mark, off];
    }
    if (!best) continue;
    free.delete(best);
    pairs.set(one, best);
  }
  const counted = theirs.filter((mark) => mark[2] >= smallest && !mark[3]);
  const lost = counted.filter((mark) => !pairs.has(mark));
  const used = (mark: Mark | undefined) => mark !== undefined && mark[2] >= smallest && !mark[3];
  return { found: counted.length - lost.length, lost, extra: [...free].filter(used).length, doubted: theirs.filter((mark) => mark[3] && used(pairs.get(mark))).length };
}

let examples: Promise<Record<string, readonly Mark[]>> | null = null;
export function fetchExamples(): Promise<Record<string, readonly Mark[]>> {
  examples ??= fetch(mapUrl('count/examples.json')).then((reply) => {
    if (!reply.ok) throw new Error(`examples.json: ${reply.status}`);
    return reply.json() as Promise<Record<string, readonly Mark[]>>;
  });
  examples.catch(() => { examples = null; }); // 次に開いたときに、取り直す
  return examples;
}
