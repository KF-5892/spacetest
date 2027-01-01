import type { BodyKind } from './bodies';

// ============================================================
// 季節の解説(FR-83)。カード(seasoncards.ts)と、太陽系の地図の「季節」(ui/seasonchart.ts)で使う。
// 傾き・日付・長さ・食・平均の光の量は、seasons.ts の計算から。ほかは、出典にあること。確かめ方は docs/06_planets.md
// ============================================================

const NASA = 'https://science.nasa.gov/';
const ARXIV = 'https://arxiv.org/pdf/';
const PSJ = 'https://iopscience.iop.org/article/10.3847/PSJ/';
const LINKS = {
  seasons: ['NASA(季節のしくみ)', `${NASA}helio-and-you-seasons-on-earth-mars-and-beyond/`],
  mercury: ['NASA(水星)', `${NASA}mercury/facts/`],
  hollows: ['水星の地面の温まり方の研究(2021年)', `${ARXIV}2101.10886`],
  photons: ['水星の地面が受ける光の研究(2023年)', `${PSJ}ad07da`],
  venus: ['NASA(金星)', `${NASA}venus/venus-facts/`],
  spin: ['金星の自転の研究(2021年)', `${ARXIV}2103.01504`],
  earth: ['NASA(地球)', `${NASA}earth/facts/`],
  orbit: ['NASA(地球の軌道と日光)', `${NASA}earth/earth-observatory/milutin-milankovitch/`],
  near: ['NASA(太陽にいちばん近い日)', `${NASA}image-article/apod-2024-january-13-circling-the-sun/`],
  moon: ['NASA(月の季節)', `${NASA}svs/moon-essentials-seasons/`],
  pole: ['NASA(月の南極の日当たり)', `${NASA}photojournal/south-pole-illumination-map/`],
  mars: ['NASA(火星)', `${NASA}mars/facts/`],
  dust: ['NASA(火星の季節)', `${NASA}resource/seasons-in-the-martian-year-as-the-red-planet-orbits-the-sun/`],
  frost: ['NASA(火星の周回機の成果)', `${NASA}mission/mars-reconnaissance-orbiter/science-highlights/`],
  jupiter: ['NASA(木星)', `${NASA}jupiter/jupiter-facts/`],
  haze: ['木星の成層圏の研究(2018年)', `${ARXIV}1802.08697`],
  io: ['イオの大気の22年間の観測(2024年)', `${ARXIV}2405.19253`],
  saturn: ['NASA(土星)', `${NASA}saturn/facts/`],
  shade: ['NASA(輪の影と季節)', `${NASA}missions/cassini/saturns-seasons-are-made-in-the-shade/`],
  gold: ['NASA(土星の北極の色)', `${NASA}resource/changing-colors-in-saturns-north/`],
  equinox: ['NASA(2009年の土星の春分)', `${NASA}image-article/apod-2009-august-25-equinox-at-saturn/`],
  titan: ['NASA(タイタン)', `${NASA}saturn/moons/titan/facts/`],
  clouds: ['タイタンの大気の観測(2025年)', `${ARXIV}2505.10655`],
  runaway: ['ESA(イアペトゥスの明暗)', 'https://www.esa.int/Science_Exploration/Space_Science/Cassini-Huygens/Cassini_on_the_trail_of_a_runaway_mystery'],
  uranus: ['NASA(天王星)', `${NASA}uranus/facts/`],
  tipped: ['天王星の大気の研究のまとめ(2021年)', `${ARXIV}2105.06377`],
  bright: ['NASA(木星と天王星の天気と季節)', `${NASA}missions/hubble/hubble-monitors-changing-weather-and-seasons-at-jupiter-and-uranus/`],
  ariel: ['アリエルの二酸化炭素の研究(2021年)', `${ARXIV}2111.14223`],
  neptune: ['NASA(海王星)', `${NASA}neptune/neptune-facts/`],
  cooling: ['NASA(海王星の気温の変化)', `${NASA}solar-system/new-study-finds-unexpected-temperature-changes-on-neptune/`],
  images: ['海王星の赤外線の観測(2022年)', `${PSJ}ac5aa4`],
  triton: ['トリトンの大気の観測(2024年)', `${ARXIV}2402.02476`],
  frosts: ['トリトンの季節と明るさの研究(2022年)', `${PSJ}ac5689`],
} as const satisfies Record<string, readonly [name: string, url: string]>;
type Link = keyof typeof LINKS;

// 惑星の赤道の上を回る衛星は、惑星と同じ季節を過ごす
const jovian = (own: string): string => `木星と一緒に、約11.9年で太陽のまわりを1周します。軸の傾きが約3°しかないので、季節の違いは、ほとんどありません。極では、太陽がいつも地平線の近くにあって、1年に受ける光は、赤道の20分の1ほどです。${own}`;
const saturnian = (own: string): string => `土星の赤道の上を回り、軸の傾きも土星とほぼ同じ約27°なので、季節は、土星と一緒に、約29.4年でひとめぐりします。極では、太陽の沈まない昼と、昇らない夜が、15年ほどずつ続きます。${own}`;
const uranian = (own: string): string => `天王星の赤道の上を回るので、天王星と一緒に、横倒しのまま太陽のまわりを回ります。極では、太陽の沈まない昼と、昇らない夜が、約42年ずつ続きます。1986年にボイジャー2号が通ったのは、南半球の夏至のころで、北半球は、ほとんどが夜でした。いまは、そのとき見えなかった北半球に、日が当たっています。${own}`;

const CLIMES: Record<BodyKind, readonly [text: string, ...src: Link[]]> = {
  mercury: [
    '自転の軸がほとんど傾いていないので、ほかの惑星のような季節はありません。そのかわり、経度によって、受ける光の量が違います。昼と夜の1回りは地球の176日で、そのあいだに、太陽のまわりを2周します。太陽にいちばん近づいたときに正午になるのは、いつも経度0°か180°のあたりで、90°や270°のあたりより、2.5倍ほど多くの光を受けます。このとき太陽は、空で少しあともどりして見え、日の出や日の入りを2回見られる場所もあります。極の近くの深いクレーターの底には、まったく日が当たらず、氷があるとみられています。',
    'mercury', 'hollows', 'photons',
  ],
  venus: [
    '自転の軸の傾きは3°足らずで、軌道もほぼ円なので、季節の違いは、ほとんどありません。自転は、ほとんどの惑星と反対の向きで、とても遅いため、太陽は西から昇り、次の日の出まで、地球の約117日かかります。日光の強さは、厚い雲の上での値です。',
    'venus', 'spin',
  ],
  earth: [
    '季節があるのは、自転の軸が約23.4°傾いているからです。夏の側の半球では、太陽が高く昇り、昼も長くなります。太陽にいちばん近づくのは1月の初めで、日光は、いちばん遠い7月の初めより6〜7%強いのですが、これは季節の原因ではありません。北極と南極のまわりには、1日じゅう太陽が沈まない白夜と、昇らない極夜の時期があります。夏至のころの北極は、昼が24時間続くので、1日に届く光は、赤道より多くなります。',
    'earth', 'orbit', 'near',
  ],
  moon: [
    '地球と一緒に太陽のまわりを回りますが、軸の傾きが約1.5°しかないので、季節の違いは、ほとんどありません。軸の向きが18.6年かけて1周するため、季節のひとめぐりは、地球の1年より短い、約347日です。極の近くでは、太陽がいつも地平線すれすれにあります。そのため、まったく日の当たらない所のすぐ近くに、1年の大半は日の当たる所があります。',
    'moon', 'pole',
  ],
  mars: [
    '軸の傾きが地球に近いので、地球と同じような4つの季節があります。軌道が円からずれているため、太陽に近い所では速く、遠い所ではゆっくり進み、季節の長さが大きく違います。太陽にいちばん近づくのは、南半球の春の終わりごろで、日光は、いちばん遠いときの約1.5倍です。このため、南半球の夏は、北半球の夏より短くて、日光が強くなります。南半球に春が来ると、砂嵐の多い時期が始まります。冬の極では、大気の二酸化炭素が凍るので、気圧が季節によって、最大で30%ほど変わります。',
    'seasons', 'mars', 'dust', 'frost',
  ],
  phobos: [
    '火星の赤道の上を回り、軸の向きも火星とほぼ同じなので、季節は火星と一緒にめぐります。昼と夜の1回りは、約7時間40分しかありません。夏至と冬至のころを除いて、1周するたびに、50分ほど火星の影に入ります(食)。火星に向いた側では、食が正午ごろに起きるので、1日に受ける光が、最大で3分の1ほど減ります。',
    'mars',
  ],
  deimos: [
    '火星の赤道に近い面を回り、軸の向きも火星に近いので、季節は火星と一緒にめぐります。昼と夜の1回りは、約30時間です。フォボスより火星から遠いので、火星の影に入る食が起きるのは、春分と秋分のころだけです。',
    'mars',
  ],
  jupiter: [
    '軸の傾きが約3°しかなく、ほぼまっすぐに立って回っているので、季節の違いは小さく、土星よりずっと弱いと考えられています。軌道が円から少しずれているため、太陽にいちばん近づいたときの日光は、いちばん遠いときの約1.2倍です。近づくのは、北半球の春の半ばすぎで、北半球の春と夏は、秋と冬より短くなります。',
    'jupiter', 'haze',
  ],
  io: [
    jovian('1周するたびに、2時間あまり木星の影に入ります(食)。太陽に近いときの日光は、遠いときの約1.2倍で、木星と反対の側の、薄い二酸化硫黄の大気は、2倍以上の濃さになります。地面の霜が、日光で温まって気体になるためとみられています。'),
    'io', 'jupiter',
  ],
  europa: [jovian('1周(約3.6日)するたびに、3時間近く木星の影に入ります(食)。'), 'jupiter', 'haze'],
  ganymede: [jovian('1周(約7.2日)するたびに、2〜4時間、木星の影に入ります(食)。'), 'jupiter', 'haze'],
  callisto: [jovian('木星から遠いので、木星の影に入る食が起きるのは、春分と秋分に近い、1年の半分ほどの時期だけです。'), 'jupiter', 'haze'],
  saturn: [
    '軸の傾きが約27°あり、地球や火星に似た季節があります。1年が約29.4年と長いので、1つの季節は7年前後続きます。冬の側の半球には輪の影が落ちて、そこをさらに冷やします。北極のまわりは、北半球が夏に近づいた2012年から2016年の間に、青っぽい色から金色に変わりました。日光でできるかすみが増えたためとみられています。',
    'saturn', 'shade', 'gold',
  ],
  mimas: [saturnian('春分と秋分をはさむ数年間は、1周(約23時間)するたびに、土星の影に入ります(食)。土星に向いた側では、食が正午ごろに起きるので、1日に受ける光が、最大で3分の1ほど減ります。'), 'saturn', 'equinox'],
  enceladus: [saturnian('南極点では、2009年8月から2025年5月まで、太陽が昇りませんでした。春分と秋分のころは、1周(約33時間)するたびに、土星の影に入ります(食)。'), 'saturn', 'equinox'],
  tethys: [saturnian('春分と秋分のころは、1周(約45時間)するたびに、土星の影に入ります(食)。'), 'saturn', 'equinox'],
  dione: [saturnian('春分と秋分のころは、1周(約2.7日)するたびに、土星の影に入ります(食)。'), 'saturn', 'equinox'],
  rhea: [saturnian('春分と秋分のころは、1周(約4.5日)するたびに、土星の影に入ります(食)。'), 'saturn', 'equinox'],
  titan: [
    '軸の傾きが約26°あり、季節は、土星と一緒に、約29.4年でひとめぐりします。1つの季節は7年前後続きます。メタンの雲が出る場所は、季節とともに変わります。北半球が夏至を迎える約1年前の2016年ごろから、北半球で、雲がよく見られるようになりました。2025年に、北半球は秋になり、これから、2032年の冬至へ向かいます。日光の強さは、厚いもやの上での値です。',
    'titan', 'clouds',
  ],
  iapetus: [
    '軌道も軸も、土星の赤道から傾いているので、軸の傾きは約15°で、土星や、ほかの衛星より小さくなります。昼と夜の1回りは約80日と長く、そのあいだに、暗い色の側は−146℃くらいまで温まります。そこでは、氷が少しずつ気体になり、明るくて冷たい側へ移って、また氷になります。このため、明るい側はますます明るく、暗い側はますます暗くなったと考えられています。',
    'runaway', 'saturn',
  ],
  uranus: [
    '軸がほぼ真横に倒れているので、季節は極端です。1年は約84年で、極では、太陽の沈まない昼が約42年続いたあと、太陽の昇らない夜が約42年続きます。1年を平均すると、極のほうが、赤道より多くの光を受けます。北半球は、2007年に春になり、2030年の夏至には、太陽が北極のほぼ真上から照らします。北極のまわりの明るい部分は、年ごとに明るさを増しています。',
    'uranus', 'tipped', 'bright',
  ],
  miranda: [uranian('昼と夜の1回りは約34時間で、春分と秋分をはさむ数年間は、天王星の影に入る食も起こります。'), 'tipped', 'uranus'],
  ariel: [uranian('長い夏の極では、二酸化炭素の氷が気体になり、赤道に近い冷たい所へ移って、また氷になると考えられています。'), 'ariel', 'tipped'],
  umbriel: [uranian('昼と夜の1回りは約4.1日です。天王星の影に入る食が起きるのは、春分と秋分の前後だけです。'), 'tipped', 'uranus'],
  titania: [uranian('昼と夜の1回りは約8.7日です。天王星の影に入る食が起きるのは、春分と秋分の前後だけです。'), 'tipped', 'uranus'],
  oberon: [uranian('昼と夜の1回りは約13.5日です。天王星の影に入る食が起きるのは、春分と秋分の前後だけです。'), 'tipped', 'uranus'],
  neptune: [
    '軸の傾きは約28°で、地球や火星に近いのですが、1年が約165年なので、1つの季節が40年以上続きます。南半球は、2005年に夏至を過ぎました。北半球の次の春分は、2046年です。2003年から2018年の観測では、南半球が夏なのに、成層圏の平均の気温が約8℃下がりました。はっきりした理由は、まだ分かっていません。',
    'neptune', 'cooling', 'images',
  ],
  triton: [
    '海王星の赤道から大きく傾いた軌道を、海王星の自転と逆の向きに回っています。軌道の向きが少しずつ変わるので、季節の強さや長さも、長い年月をかけて変わります。2000年ごろには、太陽が真上に来る所が南緯50°まで下がり、約650年に1度の、極端な夏が南半球に来ました。地面の窒素の氷は、温まると気体になって、薄い大気のもとになるので、気圧も季節とともに変わると考えられています。北半球の次の春分は、2046年です。',
    'triton', 'frosts',
  ],
};

export function climeOf(kind: BodyKind): { text: string; sources: (readonly [name: string, url: string])[] } {
  const [text, ...src] = CLIMES[kind];
  return { text, sources: src.map((key) => LINKS[key]) };
}
