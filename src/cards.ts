import { along, EARTH_AIR, MARS_AIR, SEA_WATER, VENUS_AIR } from './atmosphere';
import type { Zone } from './atmosphere';
import { GIANT_AIR } from './giantair';
import type { Giant } from './giantair';
import { SITE_CARDS } from './sitecards';
import { distanceText } from './sky/almanac';
import { BODIES, homeOf } from './sky/bodies';
import type { BodyKind, SatelliteKind } from './sky/bodies';
import { monthOf, orbitOf } from './sky/orbits';
import type { Line, Profile } from './ui/profile';

// 解説カードの中身(FR-22)。天体や見どころの名前で引く。実際の地形や、巨大惑星の大気に降りる場所のものは sitecards.ts にある。
// 数値の根拠は、月・火星・海の見どころは docs/03_surface-objects.md に、街は docs/04_earth-data.md に、
// 気温と大気は docs/05_atmosphere.md に、確認の度合いとともにまとめてある

export interface Card {
  readonly title?: string; // 見出し。引く名前と違うときだけ書く
  readonly layers?: BodyKind; // 内部の層の一覧を出す天体
  readonly field?: BodyKind; // 磁場の解説なら、その天体
  readonly craft?: BodyKind; // 探査機の解説なら、行き先の天体
  readonly rock?: BodyKind;  // 地質の解説なら、その天体
  readonly season?: BodyKind; // 季節の解説なら、その天体
  readonly ground?: string;  // そこへ降りられるなら、その地表の名前
  readonly figures: readonly (readonly [name: string, value: string])[];
  readonly chart?: Profile;
  readonly text: string;
  readonly note?: string; // この画面での見せ方が、実際と違うところ
  readonly sources: readonly (readonly [name: string, url: string])[];
}

// 衛星のカード。大きさ・軌道・気温・空気・見つけた人は、天体のデータから書く
function moon(kind: SatelliteKind, text: string, links: readonly (readonly [name: string, url: string])[], note?: string): Card {
  const { equator, across, polar, mean, heat, air, press, found } = BODIES[kind];
  const home = BODIES[homeOf(kind)].name;
  const round = equator / polar < 1.1;
  const days = monthOf(kind);
  const figures: [string, string][] = [
    round ? ['直径', `${Math.round(2 * mean).toLocaleString('ja-JP')} km`] : ['大きさ', `${[equator, across, polar].map((r) => Math.round(2 * r)).join('×')} km`],
    [`${home}の中心から`, `平均${distanceText(orbitOf(kind))}`],
    [`${home}を1周する時間`, `${days < 1 ? `${(24 * days).toFixed(1)}時間` : `${days.toFixed(days < 10 ? 2 : 1)}日`}(自転も同じ)`],
  ];
  if (heat) figures.push(['地面の気温', heat]);
  if (air && air !== 'なし') figures.push(['空気', air]);
  if (press !== 'ほぼ0') figures.push(['地面の気圧', press]);
  figures.push(['見つけた人', found]);
  return { figures, text, note, sources: links };
}
const UNMAPPED = '近くまで行った探査機は、1986年のボイジャー2号だけで、全体を写した地図がありません。大きさと色だけを合わせています。';

export const LATE_CARDS: Record<string, Card | undefined> = {}; // あとから読み込む、惑星の見どころ(FR-86)の解説。ui/trail.ts が入れる

export const CARDS: Readonly<Record<string, Card | undefined>> = {
  ...SITE_CARDS,

  星空: {
    figures: [
      ['描いている星', '約6等までの5,016個'],
      ['星座の数', '88'],
      ['いちばん近い明るい星', '約4.3光年'],
    ],
    text: 'どの惑星から見ても、星座の形は変わりません。太陽から約70億 km離れた探査機から見ても、いちばん近い星のずれは、月の見かけの大きさの約60分の1でした。一方、空が回る中心(天の北極)は、惑星ごとに違います。',
    note: '明るさの差は、縮めて描いています。明るい地面と一緒に撮った写真には、星は暗くて写りません。星座の線は一例です。国際天文学連合は、星座を、境界で区切った空の範囲と決めています。天の川は、観測から計算した図です。',
    sources: [
      ['星のずれの観測(2025年)', 'https://arxiv.org/pdf/2506.21666'],
      ['星座の線の研究(2022年)', 'https://arxiv.org/pdf/2110.12329'],
      ['NASA', 'https://science.nasa.gov/blogs/earth-matters/2011/09/28/where-are-the-stars/'],
    ],
  },

  地球: {
    figures: [
      ['直径', '12,756 km'],
      ['太陽から', '約1億5,000万 km'],
      ['海の広さ', '表面の約71%'],
      ['大気', '窒素78%、酸素21%'],
    ],
    text: '水が液体のままでいられる気温に恵まれ、生き物にあふれた惑星です。海の深さは平均約3.6 kmで、火山のほとんどは海の底に隠れています。',
    note: '自転の向きは、選んだ場所が正午になるように合わせています。軸の傾きは、その日のものです。',
    sources: [['NASA', 'https://science.nasa.gov/earth/facts/']],
  },
  月: {
    figures: [
      ['直径', '3,475 km'],
      ['地球から', '平均38万4,400 km'],
      ['重力', '地球の約6分の1'],
      ['大気', 'ほとんどない'],
    ],
    text: '地球との間には、地球が30個並びます。暗く見える「海」は、大昔の溶岩が固まった平原です。昼と夜の温度の差は、約300℃にもなります。',
    note: '「見本の地形」だけは、実際の場所ではなく、探査の結果をもとに作った地形です。',
    sources: [['NASA', 'https://science.nasa.gov/moon/facts/']],
  },
  火星: {
    figures: [
      ['直径', '約6,780 km'],
      ['太陽から', '約2億2,800万 km'],
      ['1日の長さ', '24.6時間'],
      ['大気', '二酸化炭素95%'],
      ['地面の気圧', '地球の約160分の1'],
    ],
    text: '赤いのは、土に含まれる鉄がさびているためです。太陽系で最も大きい峡谷、マリネリス峡谷があります。長さは約3,870 km、最も深い所は約9.3 kmです。',
    note: '「見本の地形」だけは、実際の場所ではなく、探査の結果をもとに作った地形です。',
    sources: [['NASA', 'https://science.nasa.gov/mars/facts/']],
  },
  水星: {
    figures: [
      ['直径', '約4,880 km'],
      ['太陽から', '約5,800万 km'],
      ['昼と夜のひとめぐり', '地球の176日'],
      ['1年の長さ', '地球の88日'],
      ['気温', '−180〜430℃'],
    ],
    text: '太陽にいちばん近い、いちばん小さな惑星です。空気がほとんどないので、昼は焼けるように熱く、夜は凍りつきます。2026年11月には、日本とヨーロッパの探査機ベピコロンボが、水星を回り始めました。',
    note: '地図は、2015年まで水星を回った探査機メッセンジャーの観測から作りました。',
    sources: [
      ['NASA', 'https://science.nasa.gov/mercury/facts/'],
      ['ESA', 'https://www.esa.int/articles/about-us/directorates/science/bepicolombo/arrival-bepicolombo-becomes-first-two-spacecraft-mission-at-mercury'],
    ],
  },
  金星: {
    figures: [
      ['直径', '12,104 km'],
      ['太陽から', '約1億800万 km'],
      ['昼と夜のひとめぐり', '地球の117日'],
      ['気温', '約464℃'],
      ['地面の気圧', '地球の約93倍'],
    ],
    text: '大きさは地球に近いのに、厚い二酸化炭素の大気が熱を逃がさず、太陽系でいちばん熱い惑星です。自転は、地球と逆向きです。硫酸の雲に隠れた地面は、探査機マゼランがレーダーで調べました。',
    note: '目で見える光では、雲がほとんど一様に見えます。地面は、「レーダー」と「標高」の地図で見られます。',
    sources: [['NASA', 'https://science.nasa.gov/venus/venus-facts/']],
  },
  木星: {
    figures: [
      ['直径', '142,984 km'],
      ['太陽から', '約7億7,800万 km'],
      ['1日の長さ', '9.9時間'],
      ['1年の長さ', '地球の約12年'],
      ['大気', '水素とヘリウム'],
    ],
    text: '太陽系でいちばん大きな惑星で、幅は地球の11倍あります。固い地面はなく、縞模様は、アンモニアの氷などの雲です。大赤斑は地球より大きな嵐で、300年以上前から見られています。',
    note: '地図は、ハッブル宇宙望遠鏡が2025年12月11日に写した姿です。雲の模様は、変わり続けています。',
    sources: [['NASA', 'https://science.nasa.gov/jupiter/jupiter-facts/']],
  },
  土星: {
    figures: [
      ['直径', '120,536 km'],
      ['太陽から', '約14億 km'],
      ['1日の長さ', '10.7時間'],
      ['1年の長さ', '地球の約29年'],
      ['主な輪の厚さ', '約10 m'],
    ],
    text: '水より軽い惑星です。輪は、氷や岩の無数のかけらが、それぞれに土星を回っているものです。輪の間の暗いすき間は、幅4,700 kmのカッシーニの間隙です。',
    note: '地図は2025年8月29日、輪は2018年6月6日に、ハッブル宇宙望遠鏡が写した姿です。',
    sources: [['NASA', 'https://science.nasa.gov/saturn/facts/']],
  },
  天王星: {
    figures: [
      ['直径', '51,118 km'],
      ['太陽から', '約29億 km'],
      ['1日の長さ', '約17時間'],
      ['1年の長さ', '地球の約84年'],
      ['自転軸の傾き', '97.8°'],
    ],
    text: '自転の軸がほとんど真横に倒れたまま、太陽を回っています。青緑色に見えるのは、大気のメタンが赤い光を吸い取るためです。近くまで行った探査機は、1986年のボイジャー2号だけです。',
    note: '輪は、実際には暗くてほとんど見えません。ここでは、位置が分かるように線で描いています。',
    sources: [['NASA', 'https://science.nasa.gov/uranus/facts/']],
  },
  海王星: {
    figures: [
      ['直径', '49,528 km'],
      ['太陽から', '約45億 km'],
      ['1日の長さ', '約16時間'],
      ['1年の長さ', '地球の約165年'],
      ['風', '時速2,000 km以上'],
    ],
    text: '太陽からいちばん遠い惑星で、太陽の光は約4時間かけて届きます。近くまで行った探査機は、1989年のボイジャー2号だけです。そのとき見つかった嵐「大暗斑」は、もう消えています。',
    note: '輪は、実際には暗くてほとんど見えません。ここでは、位置が分かるように線で描いています。',
    sources: [['NASA', 'https://science.nasa.gov/neptune/neptune-facts/']],
  },

  フォボス: moon(
    'phobos',
    '火星のすぐ近くを、1日に約3回まわる、いびつな形の衛星です。大きなクレーター、スティックニーの幅は約9 kmです。火星に少しずつ近づいていて、5,000万年後には、火星に落ちるか、ばらばらになって輪になると考えられています。2026年10月に打ち上げられた日本の探査機MMXは、ここの砂を持ち帰る計画です。',
    [['NASA', 'https://science.nasa.gov/mars/moons/phobos/'], ['JAXA', 'https://global.jaxa.jp/press/2026/10/20261020-1_e.html']],
    '細長い楕円体で描いています。実際の凹凸は、「標高」の地図で分かります。地図は、探査機バイキングの写真から作られたものです。',
  ),
  ダイモス: moon(
    'deimos',
    'フォボスより小さく、もっと遠くを回っています。厚さ100 mもあるかもしれない砂に覆われていて、いちばん大きなクレーターでも、幅は約2.3 kmです。',
    [['NASA', 'https://science.nasa.gov/mars/moons/deimos/']],
    '使える全球の地図が見つからなかったので、大きさ・形・色だけを合わせています。',
  ),
  イオ: moon(
    'io',
    '太陽系でいちばん火山の活動が盛んな天体です。数百の火山があり、溶岩を数十 kmの高さまで噴き上げるものもあります。木星と、外側を回るエウロパとガニメデに引かれて、地面は最大100 mも上下します。この力が生む熱で、地下がとけています。',
    [['NASA', 'https://science.nasa.gov/jupiter/jupiter-moons/io/facts/']],
    '元の地図は、色の違いが大きく写る波長の写真です。「見た目の色」では違いを縮め、「色を強調」では元に近い色で描いています。',
  ),
  エウロパ: moon(
    'europa',
    '厚さ15〜25 kmの氷の下に、深さ60〜150 kmの海があると考えられています。水の量は、地球の海の2倍にもなるかもしれません。地面は、古くても4,000万〜9,000万年前のものです。2024年に打ち上げられた探査機エウロパ・クリッパーが、木星へ向かっています。',
    [['NASA', 'https://science.nasa.gov/jupiter/jupiter-moons/europa/europa-facts/'], ['NASA(クリッパー)', 'https://science.nasa.gov/jupiter/jupiter-moons/europa/']],
  ),
  ガニメデ: moon(
    'ganymede',
    '太陽系でいちばん大きな衛星で、惑星の水星よりも大きい天体です。自分の磁場を持つと分かっている衛星は、ここだけです。厚さ約150 kmの氷の下に、深さ約100 kmの海があるとみられます。暗い所は古くてクレーターが多く、明るい所には溝が並んでいます。',
    [['NASA', 'https://science.nasa.gov/jupiter/jupiter-moons/ganymede/facts/']],
  ),
  カリスト: moon(
    'callisto',
    '岩と氷でできた地面は、太陽系の中でいちばん古く、クレーターがいちばん多いとされます。できたのは、約40億年前です。深さ約250 kmの所に、塩からい海が隠れているかもしれません。',
    [['NASA', 'https://science.nasa.gov/jupiter/jupiter-moons/callisto/facts/']],
  ),
  ミマス: moon(
    'mimas',
    '直径の約3分の1もあるクレーター、ハーシェルが目立ちます。まん中の山の高さは、約6 kmです。地面には、海があるはっきりした証拠は見つかっていません。それなのに、自転のゆれと軌道の動きは、氷の下に今も海があることを示しています。',
    [['NASA', 'https://science.nasa.gov/saturn/moons/mimas/'], ['土星の衛星の研究のまとめ(2024年)', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11255024/']],
  ),
  エンケラドス: moon(
    'enceladus',
    '太陽系の中で、いちばんよく光を反射する、まっ白な天体です。南極の近くの割れ目から、氷の粒とガスが噴き出しています。2005年に探査機カッシーニが見つけました。元は、氷の下に広がる海の水です。噴き出した氷は、土星のE環になっています。',
    [['NASA', 'https://science.nasa.gov/saturn/moons/enceladus/'], ['NASA(ミマス)', 'https://science.nasa.gov/saturn/moons/mimas/']],
    '噴き出す氷の粒と、E環は描いていません。南極の割れ目には、バグダッド溝などの名前が付いています。',
  ),
  テティス: moon(
    'tethys',
    '密度は水よりわずかに小さく、ほとんどが氷だとみられます。直径の約4割もあるクレーター、オデュッセウスと、長さ1,000 kmを超えるイタカ谷が目立ちます。谷の深さは、3〜5 kmです。',
    [['NASA', 'https://science.nasa.gov/saturn/moons/tethys/']],
  ),
  ディオネ: moon(
    'dione',
    '片側に見える明るい筋は、谷の壁にむき出しになった氷の崖です。高さ数百 mのものもあります。ディオネが1周する間に、内側のエンケラドスは、ちょうど2周します。',
    [['NASA', 'https://science.nasa.gov/saturn/moons/dione/']],
  ),
  レア: moon(
    'rhea',
    '土星の衛星の中で、タイタンの次に大きな衛星です。探査機カッシーニは2010年に、酸素と二酸化炭素を含む、ごく薄い大気を見つけました。',
    [['NASA', 'https://science.nasa.gov/saturn/moons/rhea/']],
  ),
  タイタン: moon(
    'titan',
    '厚い窒素の大気を持つ衛星です。地球のほかで、表面に液体があると分かっている天体は、ここだけです。ただし水ではなく、液体のメタンやエタンが、雨や川や湖になっています。地下には、水の海が広がると考えられてきましたが、2025年の研究は、とけかけた氷の層だとしています。',
    [
      ['NASA', 'https://science.nasa.gov/saturn/moons/titan/facts/'],
      ['NASA(地下の研究)', 'https://www.jpl.nasa.gov/news/nasa-study-suggests-saturns-moon-titan-may-not-have-global-ocean/'],
      ['ESA(ホイヘンスの測定)', 'https://www.esa.int/Our_Activities/Space_Science/Results_from_Mars_Express_and_Huygens/Titan_s_turbulence_surprises_scientists'],
    ],
    '目で見える光では、もやしか見えません。地面は、「地表(赤外線)」の地図で見られます。もやの色は、およその色です。気圧は、2005年に着陸した探査機ホイヘンスが測った値です。',
  ),
  イアペトゥス: moon(
    'iapetus',
    '進む向きの側は石炭のように暗く、反対の側は明るい、2つの顔を持つ衛星です。赤道に沿って、高さ約10 kmの山が並んでいます。',
    [['NASA', 'https://science.nasa.gov/saturn/moons/iapetus/']],
    '元の地図では、明るさの差が縮められています。ここでは、観測された反射の割合に合わせて、広げています。',
  ),
  ミランダ: moon(
    'miranda',
    '直径500 kmに満たない小さな衛星なのに、アメリカのグランドキャニオンの最大12倍も深い谷があります。「コロナ」と呼ばれる大きな地形も3つあり、ほかの天体では見つかっていません。',
    [['NASA', 'https://science.nasa.gov/uranus/moons/miranda/']],
    UNMAPPED,
  ),
  アリエル: moon(
    'ariel',
    '天王星の大きな5つの衛星の中で、いちばん明るい衛星です。地面も、天王星の衛星の中で、いちばん若いとみられます。両側を断層に挟まれた谷が、地面を横切っています。',
    [['NASA', 'https://science.nasa.gov/uranus/moons/ariel/']],
    UNMAPPED,
  ),
  ウンブリエル: moon(
    'umbriel',
    '天王星の大きな衛星の中で、いちばん暗い衛星です。当たった光の16%しか反射しません。直径約140 kmの明るい輪の模様があり、でき方は分かっていません。',
    [['NASA', 'https://science.nasa.gov/uranus/moons/umbriel/']],
    UNMAPPED,
  ),
  チタニア: moon(
    'titania',
    '天王星でいちばん大きな衛星です。長さ約1,500 kmの、断層でできた谷があります。2023年の研究は、チタニア・オベロン・アリエル・ウンブリエルの4つには、氷の下に海がありそうだとしています。',
    [['NASA', 'https://science.nasa.gov/uranus/moons/titania/'], ['NASA(海の研究)', 'https://www.jpl.nasa.gov/news/new-study-of-uranus-large-moons-shows-4-may-hold-water/']],
    UNMAPPED,
  ),
  オベロン: moon(
    'oberon',
    '天王星で2番目に大きな衛星です。ウンブリエルのようにクレーターが多く、高さ約6 kmの山が、少なくとも1つあります。',
    [['NASA', 'https://science.nasa.gov/uranus/moons/oberon/']],
    UNMAPPED,
  ),
  トリトン: moon(
    'triton',
    '太陽系の大きな衛星の中で、ただ1つ、惑星の自転と逆向きに回っています。海王星の外側にあった小さな天体が、海王星に捕らえられたものと考えられています。1989年に探査機ボイジャー2号は、高さ8 kmまで噴き上がり、風下へ140 kmも流れる煙を写しました。',
    [['NASA', 'https://science.nasa.gov/neptune/moons/triton/'], ['NASA(海王星の衛星)', 'https://science.nasa.gov/neptune/moons/facts/']],
    '北側の一様な灰色の所は、写真がない所です。',
  ),

  巨大サンゴ: {
    figures: [
      ['大きさ', '34 × 32 m'],
      ['高さ', '5.5 m'],
      ['見つかった所', 'ソロモン諸島'],
    ],
    text: '2024年に見つかった、シコロサンゴの仲間の群体と同じ大きさです。2026年には、グレートバリアリーフで長さ111 mのサンゴも報告されました。',
    sources: [['巨大な群体の論文', 'https://researchonline.jcu.edu.au/92751/1/92751.pdf']],
  },
  火山島: {
    figures: [
      ['高さ', '約250 m'],
      ['火口の直径', '570 m'],
      ['島の大きさ', '約2.5 km四方'],
    ],
    text: '小笠原の西之島を、2020年の噴火のあとの姿に合わせました。2013年からの噴火で、新しい陸地が海の上に広がった島です。まわりの海は、火山の成分で色が変わっています。',
    sources: [['Maeno ほか 2021', 'https://www.frontiersin.org/journals/earth-science/articles/10.3389/feart.2021.773819/full']],
  },
  熱水噴出孔: {
    figures: [
      ['煙突の高さ', '40 m'],
      ['頂上の水深', '約711 m'],
      ['熱水の温度', '242〜280℃'],
    ],
    text: '海底にしみ込んだ水が、マグマに熱せられて噴き出す所です。熱水に溶けていた金属が、冷たい海水に触れて固まり、煙のような粒と煙突になります。2026年に東青ヶ島カルデラで報告された煙突に合わせました。',
    sources: [['Scientific Reports 2026', 'https://doi.org/10.1038/s41598-026-58760-z']],
  },

  できたてのクレーター: {
    figures: [
      ['直径', '222 m'],
      ['深さ', '43 m'],
      ['できた時期', '2024年の春'],
    ],
    text: '太陽系で見つかっている、今の時代にできたクレーターの中で最大です。月でこの規模の衝突が起きるのは、132年に1度ほど。明るい岩くずが、中心から最大360 m先まで覆っています。',
    sources: [['Robinson ほか 2026', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC13580579/']],
  },
  縦孔: {
    figures: [
      ['穴の直径', '88〜100 m'],
      ['深さ', '112〜135 m'],
      ['ある所', '静かの海'],
    ],
    text: '溶岩が流れたあとの空洞の、天井が抜けた穴だという説がありますが、まだ確かめられていません。2024年には、底から横穴が続いていると、レーダーの観測で報告されました。中へ降りられます。',
    sources: [['Wagner・Robinson 2026', 'https://www.hou.usra.edu/meetings/lpsc2026/pdf/1627.pdf']],
  },
  若い尾根: {
    figures: [
      ['高さ', '7〜14 m'],
      ['幅', '約100 m'],
      ['できた時期', '5千万〜3億1千万年前'],
    ],
    text: '月の海の表面が、押し縮められて盛り上がった尾根です。月全体がわずかに縮んだことと、地球の引力の影響でできたと考えられています。月の歴史の中では、ごく最近のものです。',
    sources: [['Nypaver ほか 2025', 'https://iopscience.iop.org/article/10.3847/PSJ/ae226a']],
  },

  斜面の暗い筋: {
    figures: [
      ['幅', '0.5〜5 m'],
      ['長さ', '約150 m(コプラテス谷)'],
      ['伸びる時期', '暖かい季節'],
    ],
    text: '暖かい季節になると、岩の多い急な斜面を下へ伸びていく筋です。成り立ちには諸説あり、近年は、水をほとんど使わずに砂や塵が流れたとする説が続いています。',
    note: 'この画面では、季節によらずいつも見え、色も実際より濃くしています。',
    sources: [['Dundas ほか 2021', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9285055/']],
  },
  網目状の尾根: {
    figures: [
      ['尾根の幅', '約5 m'],
      ['網目の大きさ', '10〜20 m'],
      ['くぼみの深さ', '1〜2 m'],
    ],
    text: '地下水が運んだ鉱物で、岩の割れ目のまわりが固まり、ほかの所が削られて残った尾根だと考えられています。探査車キュリオシティが、2025年から調べています。',
    note: '実際にあるのは、マリネリス峡谷ではなく、ゲール・クレーターです。',
    sources: [['Siebach ほか 2026', 'https://www.hou.usra.edu/meetings/lpsc2026/pdf/1716.pdf']],
  },

  東京: {
    figures: [
      ['23区の広さ', '627.5 km²'],
      ['23区の人口', '約998万人'],
      ['満潮の海より低い土地', '23区の約2割'],
      ['9月の気温', '平均23.3℃、最高27.5℃'],
    ],
    text: '西側は標高8〜50 mほどの台地、東側は8 m以下の低い土地です。海に近い「ゼロメートル地帯」には約150万人が暮らし、堤防と水門で水を防いでいます。',
    note: '建物の位置・形・高さは、国の測量と地図に基づきます。外壁や塔の形には推定が混じり、遠くの郊外は架空です。',
    sources: [['国土交通省 PLATEAU', 'https://www.mlit.go.jp/plateau/'], ['東京都の統計', 'https://www.toukei.metro.tokyo.lg.jp/kurasi/2026/ku26-23.htm'], ['東京都港湾局', 'https://www.kouwan.metro.tokyo.lg.jp/inquiry/madoguchi/kensetsu-jimusyo/umetatekankyo'], ['気象庁', 'https://www.data.jma.go.jp/stats/etrn/view/nml_sfc_ym.php?prec_no=44&block_no=47662']],
  },
  東京タワー: {
    figures: [
      ['高さ', '333 m'],
      ['開業', '1958年12月23日'],
      ['展望台', '150 mと250 m'],
    ],
    text: '約1年半で建てられ、できたときはパリのエッフェル塔を抜いて、世界一高い自立した鉄塔でした。朱色に近いオレンジと白の2色で、およそ7年ごとに塗り直しています。',
    sources: [['東京タワー', 'https://www.tokyotower.co.jp/plan/towerpedia/']],
  },
  東京スカイツリー: {
    figures: [
      ['高さ', '634 m'],
      ['開業', '2012年5月22日'],
      ['展望台', '350 mと450 m'],
    ],
    text: '自立した電波塔として世界一の高さです。足もとは1辺が約68 mの三角形で、上へ行くにつれて円に変わります。高さの634は、この地方の昔の国の名「むさし」に合わせた数です。',
    sources: [['東京スカイツリー', 'https://www.tokyo-skytree.jp/about/outline/']],
  },
  皇居と東京駅: {
    figures: [
      ['堀の水面', '12の堀で約37 ha'],
      ['駅舎の長さ', '約335 m'],
      ['駅舎の完成', '1914年'],
    ],
    text: '皇居は江戸城の跡です。約60 mあったとされる天守は1657年の火事で焼け、建て直されませんでした。東京駅の駅舎は、空襲で失った丸屋根と3階を2012年に取り戻しました。',
    sources: [['環境省', 'https://www.env.go.jp/garden/kokyogaien/1_intro/outline.html'], ['鹿島建設', 'https://www.kajima.co.jp/news/digest/dec_2012/feature/topics5/index-j.html']],
  },
  渋谷: {
    figures: [
      ['谷の深さ', '約20 m'],
      ['交差点を渡る人', '1回に最大約3,000人'],
      ['駅の上のビル', '229 m'],
    ],
    text: '名前のとおり、谷にある街です。渋谷川は1960年代に大部分がふたをされ、駅の下には大雨を約4,000 m³ためる水槽があります。駅前の交差点は、1973年からどの向きにも渡れるようになりました。',
    note: '広告の画面は、色の模様だけを描いています。',
    sources: [['渋谷区', 'https://www.city.shibuya.tokyo.jp/contents/kusei/shibuya-data/articles/article03.html'], ['渋谷センター商店街', 'https://center-gai.jp/about/data/']],
  },
  西新宿: {
    figures: [
      ['都庁の高さ', '243 m'],
      ['都庁の完成', '1991年'],
      ['もとの浄水場', '約34 ha'],
    ],
    text: '1965年まで、東京に水道の水を送る淀橋浄水場がありました。その区画が、今も碁盤の目の道に残っています。道より低い所から建つビルが多いのは、水をためる池の底に建てたためです。',
    sources: [['新宿区の観光案内', 'https://bunkakanko-annai.city.shinjuku.lg.jp/shosai3/?id=I908'], ['東京都', 'https://www.english.metro.tokyo.lg.jp/w/000-101-000543']],
  },
  レインボーブリッジ: {
    figures: [
      ['橋の長さ', '798 m'],
      ['塔の高さ', '海面から126 m'],
      ['開通', '1993年8月26日'],
    ],
    text: '2本の塔の間は570 mあります。羽田空港が近いので、塔の高さは抑えられました。芝浦側の道は、橋の高さまで上る長さをとるために、直径270 mの輪を描いています。',
    sources: [['首都高速道路', 'https://www.shutoko.jp/fun/lightup/rainbowbridge/overview/']],
  },

  ニューヨーク: {
    figures: [
      ['陸地の広さ', '約778 km²'],
      ['人口', '約880万人'],
      ['マンハッタンの人口', '約169万人'],
      ['9月の気温', '平均20.7℃、最高24.6℃'],
    ],
    text: 'マンハッタンの碁盤の目の道は、1811年の計画から生まれました。155本の通りと12本の大通りを引き、通りと通りの間は、どこも約61 mにそろえています。',
    note: '建物の形と位置は地図のとおりです。外壁には推定が混じり、遠くの郊外は架空です。',
    sources: [['米国国勢調査局', 'https://www.census.gov/quickfacts/newyorkcitynewyork'], ['ニューヨーク市博物館', 'https://thegreatestgrid.mcny.org/greatest-grid/making-the-plan'], ['米国国立気象局', 'https://www.weather.gov/media/okx/Climate/CentralPark/nycnormals.pdf']],
  },
  自由の女神: {
    figures: [
      ['地面からの高さ', '約93 m'],
      ['像だけの高さ', '約46 m'],
      ['除幕', '1886年10月28日'],
    ],
    text: '厚さ約2.4 mmの銅の板でできています。はじめは銅の茶色でしたが、空気に触れて変わり、1906年までに今の緑色になりました。台座の下の星の形は、11の角を持つ古い砦です。',
    sources: [['米国国立公園局', 'https://www.nps.gov/stli/learn/statue-of-liberty-facts.htm']],
  },
  'ロウアー・マンハッタン': {
    figures: [
      ['最も高いビル', '541 m'],
      ['そのビルの開業', '2014年11月3日'],
      ['西の岸の埋め立て地', '約37 ha'],
    ],
    text: 'ワン・ワールド・トレード・センターは、西半球で最も高いビルです。高さの1,776フィートは、米国が独立した年に合わせています。西の岸の街は、前の世界貿易センターの基礎を掘った土などで埋め立てました。',
    sources: [['CTBUH', 'https://www.ctbuh.org/history/one-world-trade-center-height'], ['バッテリー・パーク市公社', 'https://bpca.ny.gov/timeline/bpca-is-created/']],
  },
  ブルックリン橋: {
    figures: [
      ['2本の塔の間', '約486 m'],
      ['塔の高さ', '約84 m'],
      ['開通', '1883年5月24日'],
    ],
    text: '開通したときは世界で最も長いつり橋で、亜鉛でおおった鋼の針金を初めて使いました。主任技師が病気で現場に出られなくなると、妻のエミリー・ローブリングが工事を取り仕切りました。',
    sources: [['ニューヨーク市', 'https://www.nyc.gov/html/dot/html/infrastructure/brooklyn-bridge.shtml'], ['米国土木学会', 'https://www.asce.org/about-civil-engineering/history-and-heritage/historic-landmarks/brooklyn-bridge']],
  },
  'エンパイア・ステート・ビル': {
    figures: [
      ['高さ', '約381 m'],
      ['アンテナの先まで', '約443 m'],
      ['開業', '1931年5月1日'],
    ],
    text: '1年と45日で建てられ、およそ40年の間、世界一高い建物でした。雷が年に約25回落ちます。頂上は飛行船をつなぐ柱として計画されましたが、実用にはなりませんでした。',
    sources: [['エンパイア・ステート・ビル', 'https://www.esbnyc.com/about/facts-figures']],
  },
  タイムズスクエア: {
    figures: [
      ['名前がついた年', '1904年'],
      ['歩く人', '1日に約22万人'],
      ['年越しの球', '直径約3.8 m'],
    ],
    text: '大みそかに光る球が降りる催しは、1907年に始まりました。このあたりの建物は、光る看板をつけて、日没から午前1時まで消さないように、市の規則で決められています。',
    note: '広告の画面は、色の模様だけを描いています。',
    sources: [['タイムズスクエア・アライアンス', 'https://www.timessquarenyc.org/times-square-alliance/history'], ['市の規則', 'https://zr.planning.nyc.gov/article-viii/chapter-1/81-732']],
  },
  セントラルパーク: {
    figures: [
      ['広さ', '約3.4 km²'],
      ['木の数', '18,000本以上'],
      ['造った時期', '1858〜1873年'],
    ],
    text: '自然の森のように見えますが、すべて人の手で造られました。動かした石と土は、約380万 m³にもなります。この場所にあったセネカ・ビレッジの225人は、公園のために立ち退かされました。',
    sources: [['セントラルパーク・コンサーバンシー', 'https://www.centralparknyc.org/park-history']],
  },

  パリ: {
    figures: [
      ['広さ', '105.4 km²'],
      ['人口', '約210万人'],
      ['建てられる高さ', '最大37 m'],
      ['9月の気温', '平均17.2℃、最高21.5℃'],
    ],
    text: '屋根の高さがそろって見えるのは、道の幅に合わせて建物の高さを決めてきたためです。19世紀には、知事のオスマンが古い街を切り開き、まっすぐな大通りを何本も通しました。',
    note: '建物の位置と形は地図、高さの多くは国の測量に基づきます。屋根や外壁には推定が混じり、遠くの郊外は架空です。',
    sources: [['フランス国立統計経済研究所', 'https://www.insee.fr/fr/statistiques/1405599?geo=COM-75056'], ['パリ市', 'https://www.paris.fr/pages/haussmann-l-homme-qui-a-transforme-paris-23091'], ['フランス気象局', 'https://donneespubliques.meteofrance.fr/FichesClim/FICHECLIM_75114001.pdf']],
  },
  エッフェル塔: {
    figures: [
      ['高さ', '330 m'],
      ['鉄の骨組みの重さ', '7,300 t'],
      ['鉄の部品', '18,038個'],
    ],
    text: '2年2か月と5日で建てられ、1889年に開きました。日の当たる側の鉄が伸びて少し曲がるので、塔の先は、1日のうちに直径約15 cmの輪を描くように動きます。',
    sources: [['エッフェル塔', 'https://www.toureiffel.paris/fr/le-monument/chiffres-cle']],
  },
  凱旋門: {
    figures: [
      ['高さ', '約50 m'],
      ['幅', '約45 m'],
      ['完成', '1836年7月29日'],
    ],
    text: 'ナポレオンの命令で1806年に建て始め、完成まで30年かかりました。12本の大通りがここに集まり、空から見ると星の形になります。下の無名戦士の墓では、1923年から毎夕、火がともし直されています。',
    sources: [['凱旋門', 'https://www.paris-arc-de-triomphe.fr/en/discover/history-of-the-arc-de-triomphe']],
  },
  ルーヴル宮: {
    figures: [
      ['床の広さ', '約24.4万 m²'],
      ['ピラミッドの高さ', '約21.6 m'],
      ['ガラスの数', '673枚'],
    ],
    text: '1190年に建て始めた砦が、王の宮殿を経て、美術館になりました。中庭のガラスのピラミッドは1989年にできた入り口で、エジプトのギザの大ピラミッドと同じ比率の形です。',
    sources: [['ルーヴル美術館', 'https://presse.louvre.fr/le-musee-du-louvre-en-bref/?lang=fr']],
  },
  ノートルダム大聖堂: {
    figures: [
      ['尖塔の先まで', '96 m'],
      ['正面の2つの塔', '69 m'],
      ['長さ', '約128 m'],
    ],
    text: '2019年4月の火事で屋根と尖塔を失い、2024年12月に再び開きました。尖塔は19世紀の形のとおりに造り直され、そのまわりの骨組みと合わせて、約1,000本のオークの木が使われました。',
    sources: [['ノートルダム大聖堂', 'https://www.notredamedeparis.fr/en/understand/architecture/the-spire/']],
  },
  モンマルトルの丘: {
    figures: [
      ['丘の高さ', '標高130 m'],
      ['寺院の高さ', '83 m'],
      ['寺院を支える穴', '83本、深さ33 m'],
    ],
    text: '頂上の白い建物は、サクレ・クール寺院です。雨に当たると白くなる石で建てたので、今も白く見えます。この丘では、しっくいの材料になる石こうが掘られていました。',
    sources: [['パリ市', 'https://www.paris.fr/pages/le-sacre-coeur-de-montmartre-qui-fete-ses-150-ans-n-a-pas-pris-une-ride-30567']],
  },
  アンヴァリッド: {
    figures: [
      ['ドームの高さ', '107 m'],
      ['ドームの金ぱく', '55万枚、12.6 kg'],
      ['創立', '1670年'],
    ],
    text: '傷ついた兵士や年老いた兵士のために、ルイ14世が建てました。金色のドームは、エッフェル塔ができるまでパリで最も高い建物でした。ドームの下に、ナポレオンの墓があります。',
    sources: [['軍事博物館', 'https://www.musee-armee.fr/fileadmin/user_upload/Ressources_pedagogiques/2025/DossierPedagogique_Hotel_des_invalides_BATVF.pdf']],
  },
};

const AIR_CHART = { title: '高さごとの気温', measure: '高さ', unit: 'km', down: false, ticks: [0, 40, 80, 120], heat: [-150, -100, -50, 0, 50, 100], names: 91 };
const EARTH_LINE = { name: '地球', points: EARTH_AIR };
const MARS_LINE = { name: '火星', points: MARS_AIR };
const LOW_EARTH = { name: '地球', points: [...EARTH_AIR.filter(([km]) => km < 60), [60, along(EARTH_AIR, 60)] as const] };

// 木星から海王星まで。地面がないので、高さの代わりに気圧で表す
const DEEP_CHART = { title: '気圧ごとの気温', measure: '気圧', unit: 'hPa', down: true, log: true, ticks: [0, 1, 2, 3, 4], ends: [-0.5, 4.4] as const, names: 0.4, tall: 166 };
const giantLine = (name: string, kind: Giant, left = false): Line => {
  const { rows, known } = GIANT_AIR[kind];
  return { name, left, points: rows.map(([hpa, kelvin]) => [Math.log10(hpa), kelvin - 273.15] as const), known: known < rows[rows.length - 1][0] ? Math.log10(known) : undefined };
};
const band = (name: string, top: number, base: number) => [name, Math.log10(top), Math.log10(base)] as const;
const GIANT_IMAGE = '雲の形と厚さ、下の層の色は、想像です。';

// 大気の解説(FR-34)。計器を押すと、今いる所のものを開く
export const AIR_CARDS: Readonly<Record<Zone, Card & { readonly title: string }>> = {
  earth: {
    title: '地球の大気',
    figures: [
      ['海面での気圧', '約1,013 hPa'],
      ['1 km昇るごとに', '約6.5℃下がる'],
    ],
    chart: {
      ...AIR_CHART,
      lines: [EARTH_LINE, MARS_LINE],
      layers: [['熱圏', 104], ['中間圏', 68], ['成層圏', 32], ['対流圏', 6]],
    },
    text: '空気の重さの約8割は、高さ約11 kmまでの対流圏にあります。その上の成層圏では、オゾンが太陽の紫外線を吸って暖まるので、昇るほど気温が上がります。火星には、この暖かい層がありません。二酸化炭素は増え続けていて、2026年9月の世界の平均は425 ppmでした。',
    note: '計器の値は、9月の平年値と高さから計算したもので、今日の天気ではありません。',
    sources: [['米国海洋大気庁', 'https://www.noaa.gov/jetstream/atmosphere'], ['二酸化炭素の観測', 'https://gml.noaa.gov/ccgg/trends/global.html'], ['標準大気', 'https://ntrs.nasa.gov/citations/19770009539']],
  },
  sea: {
    title: '海の水温と水圧',
    figures: [
      ['水圧', '10 mごとに約1気圧増える'],
      ['9月の海面', '約28℃'],
      ['深さ1,000 m', '約4℃'],
    ],
    chart: { title: '深さごとの水温', measure: '深さ', unit: 'm', down: true, ticks: [0, 200, 400, 600, 800, 1000], heat: [0, 10, 20, 30], lines: [{ name: '水温', points: SEA_WATER }] },
    text: '太陽の光で暖まるのは海面の近くだけで、潜るほど冷たくなります。水は空気の約800倍も重いので、圧力もすぐに増えます。熱水噴出孔の根元の、深さ約750 mでは、1 cm四方に約77 kgの重さがかかります。',
    note: '計器の水温は、小笠原の近くで測られた値をつないだものです。',
    sources: [['東京都の海洋観測', 'https://www.ifarc.metro.tokyo.lg.jp/survey/uploads/c1cc4124e605d9b49c6efe7b10e1058f.pdf'], ['気象庁の観測船の測定', 'https://www.data.jma.go.jp/kaiyou/db/vessel_obs/data-report/html/ship/ship.html']],
  },
  moon: {
    title: '月の大気',
    figures: [
      ['気圧', '地球の約300兆分の1'],
      ['赤道の正午の地面', '114〜124℃'],
      ['夜明け前の地面', '約−178℃'],
    ],
    text: '熱を運ぶ空気がないので、日なたと日かげの温度は大きく違います。2023年に南緯69度で測ったときは、日なたの斜面が82℃、1 m離れた平らな所が59℃でした。ヘリウムやネオン、アルゴンなどがごくわずかにあり、2024年の太陽嵐では、昼の側の気体が10倍以上に増えました。',
    note: '計器の値は、日の当たり方から計算した、真下の地面の温度です。',
    sources: [['NASA', 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/moonfact.html'], ['月面の温度の地図', 'https://diviner.ucla.edu/single-post/2018/04/20/new-diviner-level-4-data-products'], ['インド宇宙研究機関', 'https://www.isro.gov.in/India_Bags_Credit_First-Ever_In-Situ_Measurement.html']],
  },
  mars: {
    title: '火星の大気',
    figures: [
      ['平均の気圧', '約6.4 hPa'],
      ['1日の気温', '−83〜−23℃'],
      ['音の速さ', '1秒に約240 m'],
    ],
    chart: { ...AIR_CHART, lines: [MARS_LINE, EARTH_LINE] },
    text: '空気が薄くて熱をためられないので、昼と夜の差が大きくなります。探査車のいるジェゼロ・クレーターでは、正午の地面が5℃まで暖まりますが、空気は−23℃までしか上がりません。冬には二酸化炭素が極で凍って地面に積もり、気圧が季節で大きく変わります。2025年には、塵旋風などで起きる小さな放電も見つかりました。',
    note: '計器の値は、1976年にバイキング1号が降りながら測った値を、その場所の標高に合わせて読んだものです。',
    sources: [['NASA', 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/marsfact.html'], ['バイキング1号の観測', 'https://pds-atmospheres.nmsu.edu/data_and_services/atmospheres_data/MARS/viking/logs/Seiff%20JGR%201977.pdf'], ['探査車の気温の記録', 'https://science.nasa.gov/blog/daily-records-of-atmospheric-temperature-with-perseverance/'], ['放電の発見', 'https://www.jpl.nasa.gov/news/nasa-rover-detects-electric-sparks-in-mars-dust-devils-storms/']],
  },
  venus: {
    title: '金星の大気',
    figures: [
      ['平均の地面の気圧', '約92,100 hPa(地球の約91倍)'],
      ['平均の地面の気温', '約462℃'],
      ['1 km昇るごとに', '約8℃下がる'],
    ],
    chart: { title: '高さごとの気温', measure: '高さ', unit: 'km', down: false, ticks: [0, 20, 40, 60], heat: [-100, 0, 100, 200, 300, 400, 500], lines: [{ name: '金星', points: VENUS_AIR }, LOW_EARTH], layers: [['硫酸の雲', 54]] },
    text: '厚い二酸化炭素の大気が熱を逃がさないので、太陽にもっと近い水星より熱くなります。高い山ほど涼しく、高さ約11 kmのマクスウェル山脈の頂上は約380℃、気圧は平均の地面の半分ほどです。高さ50 kmまで昇ると、気圧は地球の海面とほぼ同じになりますが、気温はまだ約77℃あります。',
    note: '計器の値は、探査機の観測をまとめた標準の大気の表を、高さに合わせて読んだものです。',
    sources: [['標準の大気(VIRA)', 'https://ntrs.nasa.gov/api/citations/20070032693/downloads/20070032693.pdf'], ['NASA', 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/venusfact.html']],
  },
  mercury: {
    title: '水星の大気',
    figures: [
      ['昼の地面(0度と180度)', '約430℃'],
      ['昼の地面(東西90度)', '約300℃'],
      ['夜の地面', '約−170℃'],
    ],
    text: '空気がほとんどないので、昼と夜の温度は約600℃も違います。水星は、太陽を2周する間に3回自転します。そのため、太陽にいちばん近づくころに真昼になるのは、いつも経度0度か180度の所です。そこは、東西90度の所より130℃ほど熱くなります。',
    note: '計器の値は、写真に写っている日ざしの向きから計算した、真下の地面の温度です。',
    sources: [['ESA', 'https://www.esa.int/Our_Activities/Space_Science/BepiColombo/Meet_Mercury'], ['水星の温度の研究(2024年)', 'https://iopscience.iop.org/article/10.3847/PSJ/ad0e6d']],
  },
  space: {
    title: '宇宙空間',
    figures: [
      ['地球の近くの日なた', '約121℃'],
      ['火星の近くの日なた', '約46℃'],
      ['日かげ', '約−157℃'],
    ],
    text: '空気がないので、気温は測れません。計器は、船体の表面の温度を示します。国際宇宙ステーションの外側も、日なたで約121℃、日かげで約−157℃になります。約90分で地球を1周するたびに、その両方を通ります。空気は急には途切れず、地球の高さ400 kmのあたりにも、ごくわずかに残っています。',
    note: '火星の近くの値は、太陽からの距離をもとにした計算です。',
    sources: [['欧州宇宙機関', 'https://www.esa.int/media/bathed-in-sunlight']],
  },
  jupiter: {
    title: '木星の大気',
    figures: [
      ['1,000 hPaの面の気温', '−109〜−103℃'],
      ['気温を測った深さ', '約21,700 hPaまで'],
      ['赤道の風', '時速約540 kmにもなる'],
    ],
    chart: {
      ...DEEP_CHART, heat: [-200, -100, 0, 100, 200], lines: [giantLine('木星', 'jupiter'), giantLine('土星', 'saturn', true)],
      layers: [band('アンモニアの雲', 570, 800), band('水硫化アンモニウムの雲', 1300, 2300), band('水の雲', 5000, 6000)],
    },
    text: '固い地面はなく、降りるほど気圧も気温も上がり続けます。この画面では、気圧が1,000 hPaになる面を、高さ0にしました。雲は、上からアンモニアの氷、水硫化アンモニウム、水の3層と考えられています。水の雲のあたりは2〜19℃で、地球の地上と変わりません。そこから約70 km下では、150℃近くになります。',
    note: `気温は、1979年のボイジャー1号の電波と、1995年に落ちた観測機から求められた値です。雲の高さは、大赤斑の観測と計算をもとにしました。${GIANT_IMAGE}`,
    sources: [['木星の気温の研究(2022年)', 'https://arxiv.org/pdf/2205.12926'], ['木星の内部の研究(2016年)', 'https://arxiv.org/pdf/1608.02685'], ['大赤斑の雲の研究(2018年)', 'https://arxiv.org/pdf/1808.01402'], ['NASA', 'https://science.nasa.gov/jupiter/facts/']],
  },
  saturn: {
    title: '土星の大気',
    figures: [
      ['1,000 hPaの面の気温', '約−136℃'],
      ['気温を測った深さ', '約1,300 hPaまで'],
      ['赤道の風', '秒速約500 m'],
    ],
    chart: {
      ...DEEP_CHART, heat: [-200, -100, 0, 100, 200], lines: [giantLine('土星', 'saturn', true), giantLine('木星', 'jupiter')],
      layers: [band('アンモニアの雲', 700, 1300), band('下の雲の層', 2700, 4500)],
    },
    text: '成分は木星と似ていますが、もっと冷たいので、同じ種類の雲が、木星より気圧の高い所にできます。観測機を落として測ったことは、まだありません。分かっているのは、探査機の電波が大気を通り抜ける様子から求めた、約1,300 hPaまでの気温です。水の雲は、約20,000 hPaの深さにあると考えられています。',
    note: `点線は、計算した気温です。ヘリウムの割合は、まだはっきりしていません(9〜13%)。${GIANT_IMAGE}`,
    sources: [['巨大惑星の赤外線の観測(2023年)', 'https://arxiv.org/pdf/2303.16264'], ['土星の雲の研究(2016年)', 'https://arxiv.org/pdf/1611.03775'], ['巨大惑星の成分の研究(2020年)', 'https://arxiv.org/pdf/2006.13869'], ['土星の探査の提案(2014年)', 'https://arxiv.org/pdf/1404.4811'], ['NASA', 'https://science.nasa.gov/saturn/facts/']],
  },
  uranus: {
    title: '天王星の大気',
    figures: [
      ['1,000 hPaの面の気温', '約−197℃'],
      ['いちばん冷たい所', '約−224℃'],
      ['気温を測った深さ', '約2,300 hPaまで'],
    ],
    chart: {
      ...DEEP_CHART, heat: [-250, -200, -150, -100, -50], lines: [giantLine('天王星', 'uranus', true), giantLine('海王星', 'neptune')],
      layers: [band('もやの層', 1100, 1300), band('硫化水素の雲', 2000, 4000)],
    },
    text: 'とても冷たいので、メタンまで凍ります。メタンは、もやの粒のまわりで凍って大きくなり、すぐに雪になって落ちると考えられています。その高さに濃いもやの層があり、下には硫化水素の雲があります。惑星の中から出てくる熱は、海王星の約10分の1しかありません。',
    note: `点線は、計算した気温です。観測した値は、1986年にボイジャー2号の電波が、南緯2〜6度の大気を通り抜ける様子から求められました。${GIANT_IMAGE}`,
    sources: [['天王星と海王星の気温の研究(2024年)', 'https://arxiv.org/pdf/2403.13399'], ['もやの研究(2022年)', 'https://arxiv.org/pdf/2201.04516'], ['天王星の大気の研究(2021年)', 'https://arxiv.org/pdf/2105.06377'], ['天王星と海王星の内部の研究(2020年)', 'https://arxiv.org/pdf/1909.04891'], ['NASA', 'https://science.nasa.gov/uranus/facts/']],
  },
  neptune: {
    title: '海王星の大気',
    figures: [
      ['1,000 hPaの面の気温', '約−201℃'],
      ['気温を測った深さ', '約6,300 hPaまで'],
      ['太陽の光', '地球の約900分の1'],
    ],
    chart: {
      ...DEEP_CHART, heat: [-250, -200, -150, -100, -50], lines: [giantLine('海王星', 'neptune'), giantLine('天王星', 'uranus', true)],
      layers: [band('メタンの氷の雲', 195, 225), band('もやの層', 1000, 1400), band('硫化水素の雲', 3000, 6000)],
    },
    text: '太陽からいちばん遠いのに、気温は天王星と同じくらいです。惑星の中から、天王星の約10倍の熱が出てくるためです。もやの層は、メタンが凍り始める高さにあります。そのずっと上の約200 hPaには、メタンの氷の白い雲が浮かびます。もやの下には、硫化水素の雲があると考えられています。',
    note: `点線は、計算した気温です。観測した値は、ボイジャー2号の電波が北緯59〜62度の大気を通り抜ける様子と、2015年の研究から求められました。${GIANT_IMAGE}`,
    sources: [['天王星と海王星の気温の研究(2024年)', 'https://arxiv.org/pdf/2403.13399'], ['もやの研究(2022年)', 'https://arxiv.org/pdf/2201.04516'], ['天王星と海王星の内部の研究(2020年)', 'https://arxiv.org/pdf/1909.04891'], ['NASA', 'https://science.nasa.gov/neptune/facts/']],
  },
};
