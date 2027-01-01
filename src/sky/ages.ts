import { BODIES } from './bodies';
import type { BodyKind } from './bodies';
import { toCsv } from './csv';

// ============================================================
// 地面の年齢と、地球の時代の区切り(FR-82)
//  - 年齢の単位は10億年。採った場所の分かっている岩を、実験室で測れたのは地球と月で、ほかは、クレーターの数から見積もった値
//  - 見積もりは、小天体がどれだけ降ってきたかの考え方で、大きく変わる。研究ごとの値を、混ぜずに並べてある
//  - 確認の度合いと、値の食い違いは、docs/06_planets.md にまとめてある
// ============================================================

const USRA = 'https://www.hou.usra.edu/meetings/';
const PMC = 'https://pmc.ncbi.nlm.nih.gov/articles/';
const IOP = 'https://iopscience.iop.org/article/10.3847/PSJ/';
export const AGE_SOURCES = {
  stages: ['USGS(地質年代の区切り、2026年)', 'https://pubs.usgs.gov/fs/2026/3023/fs20263023.pdf'],
  rocks: ['USGS(いちばん古い岩)', 'https://pubs.usgs.gov/gip/geotime/age.html'],
  crust: ['USGS(海と大陸の地殻の年齢)', 'https://pubs.usgs.gov/gip/dynamic/Pangaea.html'],
  moon: ['月の地質の歴史(1987年)', 'https://pubs.usgs.gov/pp/1348/report.pdf'],
  mercury: ['水星の時代の見直し(2018年、要旨)', `${USRA}mercury2018/pdf/6124.pdf`],
  basins: ['水星の盆地の年代(2017年、要旨)', `${USRA}lpsc2017/pdf/2934.pdf`],
  classes: ['水星のクレーターと時代(2017年、要旨)', `${USRA}planetdata2017/pdf/7109.pdf`],
  venus: ['金星の地面の若さの解説(2026年)', `${PMC}PMC13161231/`],
  'venus-review': ['金星の研究のまとめ(2024年)', 'https://arxiv.org/pdf/2404.07669'],
  tessera: ['金星のテッセラの研究(2020年)', `${PMC}PMC7666114/`],
  galilean: ['大気のうすい天体の地面の研究(2014年)', 'https://arxiv.org/pdf/1409.1051'],
  giants: ['巨大惑星の衛星の年代の研究(2024年)', `${IOP}ad29f4`],
  uranus: ['天王星の衛星の年代の研究(2022年)', `${IOP}ac42d7`],
  saturn: ['土星の衛星の地面の年齢の研究(2015年)', 'https://arxiv.org/pdf/1509.06773'],
  'saturn-review': ['土星の衛星の研究のまとめ(2024年)', `${PMC}PMC11255024/`],
  titan: ['タイタンの全体の地形の図(2020年)', `${PMC}PMC7271969/`],
  triton: ['トリトンのクレーターの研究(2019年)', 'https://arxiv.org/pdf/1904.08073'],
  phobos: ['フォボスの地面の研究(2024年)', 'https://arxiv.org/pdf/2403.12156'],
  stickney: ['スティックニーの放出物の研究(2015年、要旨)', `${USRA}lpsc2015/pdf/1201.pdf`],
  io: ['イオの地質図(2011年)', 'https://pubs.usgs.gov/sim/3168/'],
  europa: ['エウロパの地質図(2024年)', 'https://pubs.usgs.gov/sim/3513/'],
  ganymede: ['ガニメデの地質図(2013年)', 'https://pubs.usgs.gov/sim/3237/'],
  mars: ['火星の地質図(2014年)', 'https://pubs.usgs.gov/sim/3292/'],
  deimos: ['NASA(ダイモス)', 'https://science.nasa.gov/mars/moons/deimos/'],
  callisto: ['NASA(カリスト)', 'https://science.nasa.gov/jupiter/jupiter-moons/callisto/facts/'],
  mimas: ['NASA(ミマス)', 'https://science.nasa.gov/saturn/moons/mimas/'],
  dione: ['NASA(ディオネ)', 'https://science.nasa.gov/saturn/moons/dione/'],
  rhea: ['NASA(レア)', 'https://science.nasa.gov/saturn/moons/rhea/'],
  umbriel: ['NASA(ウンブリエル)', 'https://science.nasa.gov/uranus/moons/umbriel/'],
  titania: ['NASA(チタニア)', 'https://science.nasa.gov/uranus/moons/titania/'],
  oberon: ['NASA(オベロン)', 'https://science.nasa.gov/uranus/moons/oberon/'],
  'jupiter-page': ['NASA(木星)', 'https://science.nasa.gov/jupiter/jupiter-facts/'],
  'saturn-page': ['NASA(土星)', 'https://science.nasa.gov/saturn/facts/'],
  'uranus-page': ['NASA(天王星)', 'https://science.nasa.gov/uranus/facts/'],
  'neptune-page': ['NASA(海王星)', 'https://science.nasa.gov/neptune/neptune-facts/'],
} as const satisfies Record<string, readonly [name: string, url: string]>;
export type AgeSource = keyof typeof AGE_SOURCES;

// 地球の時代。from は始まり
export interface Stage {
  name: string;
  latin: string;
  from: number;
}
export const EARTH_ERAS: readonly Stage[] = [
  { name: '冥王代', latin: 'Hadean', from: 4.567 }, { name: '太古代', latin: 'Archean', from: 4.031 }, { name: '原生代', latin: 'Proterozoic', from: 2.5 },
  { name: '古生代', latin: 'Paleozoic', from: 0.5388 }, { name: '中生代', latin: 'Mesozoic', from: 0.251902 }, { name: '新生代', latin: 'Cenozoic', from: 0.066 },
];
export const EARTH_PERIODS: readonly Stage[] = [
  { name: 'カンブリア紀', latin: 'Cambrian', from: 0.5388 }, { name: 'オルドビス紀', latin: 'Ordovician', from: 0.48685 }, { name: 'シルル紀', latin: 'Silurian', from: 0.4431 },
  { name: 'デボン紀', latin: 'Devonian', from: 0.41962 }, { name: '石炭紀', latin: 'Carboniferous', from: 0.35886 }, { name: 'ペルム紀', latin: 'Permian', from: 0.2989 },
  { name: '三畳紀', latin: 'Triassic', from: 0.251902 }, { name: 'ジュラ紀', latin: 'Jurassic', from: 0.2014 }, { name: '白亜紀', latin: 'Cretaceous', from: 0.1431 },
  { name: '古第三紀', latin: 'Paleogene', from: 0.066 }, { name: '新第三紀', latin: 'Neogene', from: 0.02304 }, { name: '第四紀', latin: 'Quaternary', from: 0.00258 },
];

// 求め方。岩の年齢を測った・クレーターの数から見積もった・積もる速さ
type Way = 'rock' | 'crater' | 'rate';
export const WAYS: Record<Way, string> = { rock: '岩や鉱物の年齢を測った', crater: 'クレーターの数から見積もった', rate: 'クレーターがないことと、積もる速さから' };
export interface Age {
  at: BodyKind;
  what: string;    // どの土地か
  old: number;     // 見積もりの幅。古いほうと、新しいほう
  young: number;
  best?: number;   // いちばんありそうな値。幅が示されていなければ old と young も同じ値
  way: Way;
  src: AgeSource;
  note?: string;
}
// 論文の書き方「値 +古いほうの幅 −新しいほうの幅」から
const about = (at: BodyKind, what: string, best: number, up: number, down: number, src: AgeSource, note?: string): Age =>
  ({ at, what, best, old: Math.min(4.567, best + up), young: Math.max(0, best - down), way: 'crater', src, note });
const between = (at: BodyKind, what: string, old: number, young: number, src: AgeSource, note?: string, way: Way = 'crater'): Age => ({ at, what, old, young, way, src, note });

// 1つの天体の中では、古い土地から並べる
export const AGES: readonly Age[] = [
  { at: 'earth', what: '大陸の地殻', old: 4.03, young: 0, best: 2.3, way: 'rock', src: 'crust', note: '平均が23億年。いちばん古い岩は40.3億年で、44億年前の鉱物の粒も見つかっています。' },
  { at: 'earth', what: '海の地殻', old: 0.18, young: 0, best: 0.055, way: 'rock', src: 'crust', note: '平均が5,500万年です。海嶺で生まれ、海溝で沈んで、入れ替わっています。' },
  between('venus', '地面のほとんど', 0.75, 0.25, 'venus', '全体で約900個のクレーターから求めた値です。10億年前までとする見積もりもあります。'),
  between('phobos', '地面', 4.3, 2.6, 'phobos', '火星の衛星になった時期によって、答えが変わります。'),
  between('phobos', 'クレーターのスティックニー', 4.2, 0.038, 'stickney', 'ずっと火星のまわりにいたなら28億〜42億年前、最近つかまったなら3,800万〜34億年前です。5億年より若いという説もあります。'),
  between('io', '地面の全体', 0, 0, 'io', 'クレーターが1つもありません。火山の噴出物が、1年に平均1 cmほど積もり続けています。', 'rate'),
  between('europa', '地面の全体', 0.18, 0.02, 'galilean', '地質図の説明では、6,000万〜1億年前ごろとされています。'),
  { at: 'ganymede', what: '暗い土地', old: 4, young: 4, best: 4, way: 'crater', src: 'galilean' },
  about('ganymede', 'いちばん古い土地', 3.36, 0.1, 0.1, 'giants', '暗い土地を約40億年前とした研究とは、小天体がどれだけ降ってきたかの考え方が違います。'),
  { at: 'ganymede', what: '明るい土地', old: 2, young: 2, best: 2, way: 'crater', src: 'galilean' },
  about('callisto', 'いちばん古い土地', 4.08, 0.07, 0.11, 'giants', '別の研究でも、約40億年前とされています。'),
  about('mimas', 'いちばん古い土地', 4.16, 0.1, 0.2, 'giants'),
  about('enceladus', 'クレーターの多い土地', 4.06, 0.1, 0.2, 'giants', 'これより古いとみられる値です。'),
  { at: 'enceladus', what: '南極の近く', old: 0.05, young: 0.05, best: 0.05, way: 'crater', src: 'saturn', note: '5,000万年ほどの若さかもしれない、とされています。' },
  about('tethys', 'いちばん古い土地', 4.28, 0.07, 0.12, 'giants'),
  about('dione', 'いちばん古い土地', 4.3, 0.05, 0.07, 'giants'),
  about('rhea', 'いちばん古い土地', 4.43, 0.02, 0.03, 'giants', 'NASAのページでは、平原の平均が約40億年とされています。'),
  about('titan', '地面の全体', 1.76, 0.5, 0.6, 'giants', '数億年とする研究もあります。'),
  about('iapetus', 'いちばん古い土地', 4.531, 0.003, 0.005, 'giants'),
  about('miranda', 'いちばん古い土地', 4.26, 0.06, 0.09, 'giants', 'ほかの3つとは、別の研究の値です。'),
  about('miranda', 'クレーターの多い土地', 3.4, 1.1, 0.9, 'uranus'),
  about('miranda', 'エルシノア・コロナ', 1.2, 1.9, 0.8, 'uranus'),
  about('miranda', 'インバネス・コロナ', 0.1, 0.4, 0.1, 'uranus'),
  about('ariel', 'いちばん古い土地', 4.06, 0.2, 0.4, 'giants', 'ほかの2つとは、別の研究の値です。'),
  about('ariel', 'クレーターの多い土地', 1.3, 2, 0.6, 'uranus'),
  about('ariel', '谷のある土地', 0.8, 1.8, 0.5, 'uranus'),
  about('umbriel', 'いちばん古い土地', 4.45, 0.01, 0.02, 'giants', '別の研究でも、約45億年前とされています。'),
  about('titania', 'いちばん古い土地', 4.46, 0.02, 0.03, 'giants', '別の研究でも、約45億年前とされています。'),
  about('oberon', 'いちばん古い土地', 4.52, 0.004, 0.004, 'giants', '別の研究でも、約45億年前とされています。'),
  between('triton', 'クレーターのある側', 0.05, 0, 'triton', '5,000万年より若いとみられます。'),
  between('triton', 'クレーターのない側', 0.006, 0, 'triton', '約600万年とみられます。'),
];
export const agesOf = (kind: BodyKind): readonly Age[] => AGES.filter(({ at }) => at === kind);

// 天体ごとの、土地の歴史と、その出典
export function storyOf(kind: BodyKind): { text: string; src: readonly AgeSource[] } {
  switch (kind) {
    case 'mercury': return {
      text: 'はじめに、いくつもの巨大な盆地と、クレーターの間の平原ができました。そのあと、トルストイ盆地、カロリス盆地の順に、大きな衝突がありました。カロリス盆地ができたあとには、溶岩とみられる、なめらかな平原が広がり、広い物は、約36億年前までにできたとみられます。大きな出来事のほとんどは、はじめの15億〜20億年のあいだに終わり、そのあとは、クレーターが少しずつ増えただけです。',
      src: ['mercury', 'basins', 'classes'],
    };
    case 'venus': return {
      text: 'クレーターは、全体で約900個しかありません。地面のほとんどは、古くても7.5億年ほどの若さです。溶岩が短い間に全体をおおったのか、少しずつ塗り替わってきたのかは、決着していません。まわりの平原より古い、でこぼこの高地(テッセラ)が、地面の約8%に残っています。',
      src: ['venus', 'venus-review', 'tessera'],
    };
    case 'earth': return {
      text: '海の地殻は、海嶺で生まれて海溝で沈むので、いちばん古い所でも約1.8億年です。陸の地殻は平均が約23億年で、いちばん古い岩は、カナダにある40.3億年前の片麻岩です。地殻が動き、水や風が削り続けているので、大昔の衝突の跡は、ほとんど残っていません。時代の名前は、地層と化石から付けられました。',
      src: ['stages', 'rocks', 'crust'],
    };
    case 'moon': return {
      text: '38億年前までのあいだに、巨大な衝突がくり返され、高地と盆地ができました。雨の海の盆地ができたのが約38.5億年前、東の海の盆地が約38億年前です。そのあと、地下からあふれた溶岩が、低い所を埋めて海になりました。海の溶岩の多くは、38億〜32億年前の物です。それからあとは、おもにクレーターが増えただけで、大昔の出来事が、よく残っています。',
      src: ['moon'],
    };
    case 'mars': return {
      text: 'ノアキス代には、巨大な衝突で盆地ができ、クレーターだらけの高地に、水が谷を刻みました。ヘスペリア代には、溶岩が広い平原をつくり、大洪水が土砂を北の低地へ運びました。アマゾニア代には、タルシスなどの火山の噴火と、氷や風の働きが続きました。いちばん若い溶岩の平原は、約3億年前よりあとの物です。',
      src: ['mars'],
    };
    case 'phobos': return {
      text: 'クレーターの数から、地面は26億〜43億年前の物とみられます。ただし、フォボスが、いつ火星の衛星になったかによって、答えが変わります。いちばん大きなクレーター、スティックニーの年齢は、5億年より若いという説から、42億年という説まであります。',
      src: ['phobos', 'stickney'],
    };
    case 'deimos': return { text: '厚い砂におおわれて、クレーターが目立ちません。地面の年齢の見積もりは、見つかりませんでした。', src: ['deimos'] };
    case 'io': return {
      text: '小天体の衝突でできたクレーターが、1つも見つかっていません。火山から出た物が、1年に平均1 cmほど積もり、地面がいつも新しくなっているためです。いちばん古いのは、断層で持ち上がった山です。山を押し上げる力がたまるには、いまのような火山の活動が、少なくとも数百万年は続いている必要があるとされています。',
      src: ['io'],
    };
    case 'europa': return {
      text: '全体の地質図に描けた、直径5 kmより大きなクレーターは、47個だけです。氷の地面は、2,000万〜1.8億年ほどの若さです。はじめに、尾根と溝が何重にも交わる平原ができました。次に、氷の地殻が引き裂かれて、帯ができました。いちばん新しいのは、地面がばらばらに割れた、カオスです。',
      src: ['europa', 'galilean'],
    };
    case 'ganymede': return {
      text: '暗い土地は約40億年前、明るい土地は約20億年前の物とみられます。明るい土地は、古い氷の地殻が引き伸ばされて、溝やなめらかな所になった物です。そのあとに、ギルガメシュ盆地をつくった、大きな衝突がありました。古いクレーターの中には、氷がやわらかかったために、平らな円い跡になった物もあります。',
      src: ['ganymede', 'galilean', 'giants'],
    };
    case 'callisto': return {
      text: '約40億年前からの、クレーターだらけの地面です。地殻が動いた跡は、見つかっていません。火山もないので、昔の衝突の跡が消えずに残り、何重もの輪を持つ大きなクレーターもあります。',
      src: ['callisto', 'galilean', 'giants'],
    };
    case 'mimas': case 'dione': case 'rhea': case 'iapetus': case 'umbriel': case 'titania': case 'oberon': {
      const { best } = AGES.find(({ at }) => at === kind)!;
      const [how, src] = ({
        mimas: ['地面は、ほとんどがクレーターで埋めつくされています。', 'mimas'],
        dione: ['クレーターの多い古い土地を、地面が割れてできた氷の崖が切っています。', 'dione'],
        rhea: ['ディオネやテティスより、クレーターの多い地面です。平原は、平均で約40億年前の物とされています。', 'rhea'],
        iapetus: ['地面の全体が古く、できたばかりのころのクレーターまで、残っているとみられます。', 'saturn'],
        umbriel: ['古いクレーターが多く残る、暗い地面です。', 'umbriel'],
        titania: ['地殻が引き伸ばされてできた、長い谷があります。', 'titania'],
        oberon: ['ウンブリエルと並んで、クレーターの多い地面です。', 'oberon'],
      } as const)[kind];
      return { text: `${how}いちばん古い所は、約${Number((10 * best!).toPrecision(3))}億年前の物とみられます。この値は、小天体がどれだけ降ってきたかの考え方で変わる、仮の値です。`, src: [src, 'giants', ...(['umbriel', 'titania', 'oberon'].includes(kind) ? ['uranus' as const] : [])] };
    }
    case 'enceladus': return {
      text: '北のほうには、40億年より古いとみられる、クレーターの多い土地があります。南極のまわりには、クレーターがほとんどなく、いまも割れ目から、水蒸気と氷の粒が噴き出して、地面を塗り替えています。その近くの地面は、5,000万年ほどの若さかもしれません。',
      src: ['saturn', 'giants'],
    };
    case 'tethys': return {
      text: 'いちばん古い所は、約43億年前の物とみられます。巨大なクレーターのオデュッセウスは、ずっとあとにできた物で、その年齢は、クレーターの多い土地の4分の1から9分の1とみられます。',
      src: ['giants', 'saturn-review'],
    };
    case 'titan': return {
      text: 'レーダーが写した約46%から作った図では、平原が65%、砂丘が17%、でこぼこの山地が14%で、湖は1.5%です。古い順に、山地、平原、砂丘と湖です。メタンの雨や風が地面を削るので、クレーターは少なく、地面は数億〜20億年ほどの若さとみられます。',
      src: ['titan', 'giants'],
    };
    case 'miranda': return {
      text: 'クレーターの多い古い土地の中に、「コロナ」と呼ばれる、ずっと若い土地があります。インバネス・コロナは、約1億年前にできたという見積もりがあります。ただし、見積もりの幅は広く、5億年前からいままでの、どこでもありえます。',
      src: ['uranus', 'giants'],
    };
    case 'ariel': return {
      text: '天王星の大きな衛星の中で、いちばん若く見えます。クレーターの多い土地の年齢は、約13億年という見積もりと、約41億年という見積もりがあり、はっきりしていません。その土地を切る谷は、もっと若いとみられます。',
      src: ['uranus', 'giants'],
    };
    case 'triton': return {
      text: 'クレーターがとても少なく、地面は5,000万年より若いとみられます。クレーターのほとんどない側は、約600万年という見積もりです。地下から出た氷が、地面を塗り替えてきたとみられますが、近くで見た探査機は、1989年のボイジャー2号だけです。',
      src: ['triton'],
    };
    default: return { text: `${BODIES[kind].name}には、固い地面がありません。いつも動いている雲とガスには、昔の跡が残らないので、地質図も、地面の年齢もありません。まわりを回る衛星の地面には、昔の出来事が残っています。`, src: [`${kind}-page`] };
  }
}

// 地面はあるのに、地質図を重ねていない天体の、そのわけ
export function lackOf(kind: BodyKind): string {
  const why: Partial<Record<BodyKind, string>> = {
    earth: '地球の全体の地質図は、まだ重ねていません。',
    callisto: '全体の地質図は、紙の図を写した画像しか見つからず、重ねていません。',
    titan: '全体の地形の図は、データが公開されておらず、頼んで分けてもらう物なので、重ねていません。',
  };
  return why[kind] ?? '重ねられる全体の地質図は、見つかりませんでした。';
}

// 表計算ソフトで開ける一覧
export function agesCsv(): string {
  const ma = (giga: number) => Number((1000 * giga).toPrecision(5));
  return toCsv([
    ['天体', '土地', '年齢の見積もり(100万年)', '古いほう(100万年)', '新しいほう(100万年)', '求め方', '補足', '出典'],
    ...AGES.map(({ at, what, best, old, young, way, note, src }) => [BODIES[at].name, what, best === undefined ? '' : ma(best), ma(old), ma(young), WAYS[way], note ?? '', AGE_SOURCES[src][1]]),
  ]);
}
