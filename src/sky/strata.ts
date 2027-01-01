import type { Keyed } from '../world/charted';
import { EARTH_ERAS, EARTH_PERIODS } from './ages';
import type { BodyKind } from './bodies';
import { BODIES } from './bodies';
import { toCsv } from './csv';
import { isRocky } from './rocks';
import type { Rocky } from './rocks';

export * from './ages';

// ============================================================
// 地質図の単元(同じ成り立ち・同じ時代の土地)と、その時代(FR-82)
//  - 単元の並びは、地図のファイル(public/planets/*-geology.bin)の番号の順で、tools/planets/geology.py の UNITS と同じ。
//    AREA は、そのファイルから数えた、天体の全表面に占める割合(%)。どちらも tools/planets/check_geology.mjs で確かめる
//  - 単元の分け方と成り立ちは、それぞれの地質図の説明に従い、短い日本語にした。単元や時代の日本語名は、このアプリでの呼び方
//  - 時代は、重なり方とクレーターの数から決めた順番。何億年前かは、クレーターの数から見積もった値で、決め方によって違う
//  - 出典と、元の図との違いは、docs/06_planets.md にまとめてある
// ============================================================

// 成り立ちの仲間。色は、色覚の違いがあっても、隣り合う物を見分けられる組から選んだ
export type Origin = 'lava' | 'crater' | 'basin' | 'high' | 'low' | 'ice' | 'apron' | 'mix' | 'none';
export const ORIGIN_COLORS: Record<Origin, string> = {
  lava: '#eb3b19', crater: '#f7c51a', basin: '#007ce3', high: '#6d430b', low: '#1e9670', ice: '#dcf1fd', apron: '#ee8ec5', mix: '#7d37a1', none: '#989898',
};
// 時代の色。暗いほど古く、明るいほど新しい
export const ERA_COLORS = ['#25524e', '#236c66', '#25877e', '#39a195', '#5bbaad', '#85d1c4', '#b3e7dd', '#dbfef6'] as const;

export interface Kin {
  origin: Origin;
  name: string;
  how: string; // この仲間の、大まかな成り立ち
}
export interface Era {
  name: string;
  latin: string;
  from: readonly number[]; // 始まり(10億年前)。Sheet.models の順。決められていなければ空
}
export interface Unit {
  code: string;  // 元の図の記号
  name: string;
  latin: string; // 元の図の名前
  origin: Origin;
  first: number | null; // 始まりと終わりの時代(Sheet.eras の番号)。分けられていなければ null
  last: number | null;
  what: string;  // 何で、どうやってできたか
  area: number;  // 天体の全表面に占める割合(%)
}
export interface Sheet {
  at: Rocky;
  kin: readonly Kin[];
  eras: readonly Era[];    // 古い順
  models: readonly string[]; // 年代の決め方
  units: readonly Unit[];  // 番号の順。番号は1から
  title: string;           // 元の図の名前
  by: string;              // 著者と年
  scale: string;           // 縮尺
  from: string;            // 図のもとになった写真など
  url: string;
  note: string;            // 読むときに気をつけること
  gap?: string;            // 地図のない所の説明
}

type Span = number | readonly [first: number, last: number] | null;
type Row = readonly [code: string, name: string, latin: string, origin: Origin, span: Span, what: string];

// 同じ説明を使う単元
const SECOND = '衝突で飛び散った岩のかたまりが、落ちてできた、小さなクレーターの集まりです。';
const CHAIN = '大きな衝突で飛び散った岩が、並んで落ちた跡とみられる、クレーターの列です。';
const MIXED = '岩のくずれた物と、クレーターや盆地の放出物が、複雑にまざっています。';
const RAYED = 'クレーターの外側に、放射状に広がった放出物と、二次クレーターです。';

// ------------------------------------------------------------
// 月
// ------------------------------------------------------------
const MOON: readonly Row[] = [
  ['Cc', '光条のあるクレーター', 'Copernican Crater', 'crater', 5, 'ふちが鋭く、明るいクレーターです。明るい筋(光条)が、まわりへ伸びています。'],
  ['Ccc', '新しいクレーターの列', 'Crater, Catena', 'crater', 5, '重なり合ったクレーターが、列になって並んでいます。'],
  ['Csc', '新しい二次クレーター', 'Copernican Crater, Secondary', 'crater', 5, SECOND],
  ['Ec', 'やや新しいクレーター', 'Eratosthenian Crater', 'crater', 4, 'ふちは鋭いか、少しくずれています。明るい筋は、もうありません。'],
  ['Ecc', 'やや新しいクレーターの列', 'Eratosthenian Crater, Catena', 'crater', 4, CHAIN],
  ['EIp', '火山の台地', 'Eratosthenian Imbrian Plateau', 'lava', [2, 4], '嵐の大洋にある、まわりの海より高い台地です。火山のドームや円すいの丘と、暗い噴出物でできています。'],
  ['Em', '若い溶岩の海', 'Eratosthenian Mare', 'lava', 4, 'クレーターの少ない、暗い平原です。薄く広がった若い溶岩か、火山の噴出物で、流れの先のふちも見えます。'],
  ['Esc', 'やや新しい二次クレーター', 'Eratosthenian Secondary Crater', 'crater', 4, SECOND],
  ['Ib', '盆地と放出物', 'Imbrian Basin, Undivided', 'basin', [2, 3], '環のある盆地ができたときに積もった物です。シュレーディンガーのまわりなどにあります。'],
  ['Ibm', 'シュレーディンガーの環', 'Imbrian Basin, Massif', 'basin', [2, 3], '衝突で持ち上がった岩が、弧を描いて並び、内側の環をつくっています。'],
  ['Ic', 'くずれたクレーター', 'Imbrian Crater, Undivided', 'crater', [2, 3], 'おもに直径40 kmより小さく、底が広くて平らです。まわりの放出物は、ほとんど残っていません。'],
  ['Ic1', '東の海より古いクレーター', 'Imbrian Crater, Lower', 'crater', 2, '雨の海の盆地よりあと、東の海の盆地より前にできました。東の海から飛んできた物をかぶっています。'],
  ['Ic2', '東の海より若いクレーター', 'Imbrian Crater, Upper', 'crater', 3, '東の海の盆地よりあと、海をつくる溶岩より前にできました。'],
  ['Icc', '古いクレーターの列', 'Imbrian Crater, Catena', 'crater', [2, 3], CHAIN],
  ['Icf', '底の割れたクレーター', 'Imbrian Crater, Fracture Floor', 'crater', [2, 3], '底が盛り上がり、溝や割れ目が走っています。かたい岩が、下から持ち上げられて伸びました。'],
  ['Id', '暗い火山灰', 'Imbrian Dark Mantle', 'lava', [2, 3], '月で、特に暗い土地です。火山から噴き出した細かい物が、地面をおおっています。'],
  ['Ig', '溝のある土地', 'Imbrian Grooved', 'basin', [2, 3], 'クレーターのふちや壁に、放射状の溝があります。雨の海の放出物か、衝突の揺れの跡か、分かっていません。'],
  ['Iia', '雨の海のふちの丘', 'Imbrian Imbrium Alpes Formation', 'basin', 2, '直径2〜5 kmの丘が、すき間なく並びます。雨の海の盆地の放出物か、押しつぶされた岩とみられます。'],
  ['Iiap', '雨の海のふちの割れた岩', 'Imbrian Imbrium Apenninus Formation', 'basin', 2, 'ひどく割れた大きな岩の間を、雨の海の盆地の放出物が埋めています。'],
  ['Iic', '雨の海の二次クレーター', 'Imbrian Imbrium Crater', 'basin', 2, '雨の海の盆地ができたときに飛び散った岩が、放射状に並んで落ちた跡です。'],
  ['Iif', '雨の海の放出物', 'Imbrian Imbrium Fra Mauro Formation', 'basin', 2, '雨の海の盆地から飛び散った物が、尾根の並ぶ模様をつくって積もりました。フラ・マウロ層と呼ばれます。'],
  ['Im1', '古い溶岩の海', 'Imbrian Mare, Lower', 'lava', [2, 3], '平らな暗い平原です。古い玄武岩の溶岩で、東の海の盆地と同じくらい古いかもしれません。'],
  ['Im2', '溶岩の海', 'Imbrian Mare, Upper', 'lava', 3, '玄武岩の溶岩が、低い所を埋めて固まった、暗くて平らな平原です。しわのような尾根が、たくさんあります。'],
  ['Imd', '溶岩のドーム', 'Imbrian Mare, Dome', 'lava', [2, 3], '斜面の急な、ドームや円すいの形の山です。火山か、地下に入った溶岩が持ち上げた物です。'],
  ['INp', '古い平原', 'Imbrian Nectarian Plains', 'low', [1, 3], '盆地ができた衝突で運ばれてきた物とみられる、平らな土地です。'],
  ['INt', 'なだらかな高地', 'Imbrian Nectarian Terra', 'high', [1, 3], `ゆるやかに波打つ高地です。${MIXED}`],
  ['Iohi', '東の海の放出物(内側)', 'Imbrian Orientale Hevelius Formation, Inner Facies', 'basin', 2, '東の海の盆地から、熱い放出物が地面をはうように流れ、渦や筋の模様を残しました。'],
  ['Ioho', '東の海の放出物(外側)', 'Imbrian Orientale Hevelius Formation, Outer Facies', 'basin', 2, '東の海の盆地の放出物が、薄くなって、途切れとぎれになる所です。'],
  ['Iohs', '東の海の二次クレーター', 'Imbrian Orientale Hevelius Formation, Secondary Crater Facies', 'basin', 2, '東の海の盆地から飛び散った岩が落ちてできた、クレーターの列や集まりです。'],
  ['Iom', '東の海の溶けた岩', 'Imbrian Orientale Maunder Formation', 'basin', 2, '盆地ができた衝突で溶けた岩が、固まった平原です。細かい割れ目が、たくさん走っています。'],
  ['Iork', '東の海のこぶの多い土地', 'Imbrian Orientale Montes Rook Formation, Knobby Facies', 'basin', 2, '盆地のふちの地面が、めくれて裏返しに積もった物の、いちばん上の部分です。'],
  ['Iorm', '東の海の環の山', 'Imbrian Orientale Montes Rook Formation, Massif Facies', 'basin', 2, '盆地ができたときに持ち上がった岩の山で、2番目と3番目の環をつくっています。'],
  ['Ip', '明るい平原', 'Imbrian Plains', 'low', [2, 3], '低い所やクレーターの底を埋める、なめらかな土地です。東の海などの大きな衝突の放出物とみられます。'],
  ['Isc', '古い二次クレーター', 'Imbrian Crater, Secondary', 'crater', [2, 3], SECOND],
  ['It', 'なめらかな高地', 'Imbrian Terra', 'high', [2, 3], `起伏とクレーターの少ない高地です。${MIXED}`],
  ['Itd', '高地のドーム', 'Imbrian Terra, Dome', 'high', [2, 3], 'クレーターに似た形ですが、放出物がほとんどありません。地面の岩の違いか、火山灰を噴いたくぼ地かもしれません。'],
  ['Nb', '古い盆地', 'Nectarian Basin, Undivided', 'basin', 1, '盆地のふちの壁やくずれた岩と、丘や尾根の集まりです。衝突でできた地形と、その放出物です。'],
  ['Nbl', '雨の海の衝突で割れた岩', 'Nectarian Basin, Lineated', 'basin', 1, '鋭い尾根と深い谷が並びます。もとの岩が、雨の海の盆地の衝突で、いたる所で割れました。'],
  ['Nbm', '古い盆地の環の山', 'Nectarian Basin, Massif', 'basin', 1, '盆地ができたときに持ち上がった、幅10〜30 kmの岩の山です。環の、いちばん高い所です。'],
  ['Nbsc', '古い盆地の二次クレーター', 'Nectarian Basin, Secondary Crater', 'basin', 1, '盆地のまわりに放射状に並ぶ、クレーターの列や集まりです。'],
  ['Nc', '古いクレーター', 'Nectarian Crater', 'crater', 1, 'ふちはかなり丸くなり、底は広く平らです。まわりの放出物は、ほとんど残っていません。'],
  ['Nnj', '神酒の海の放出物', 'Nectarian Nectaris Janssen Formation', 'basin', 1, '神酒の海の盆地から、尾根やがけや溝が、放射状に伸びています。'],
  ['Np', '古い明るい平原', 'Nectarian Plains', 'low', 1, '大きくて古いクレーターの多い、平らな土地です。大きな衝突の放出物かもしれませんが、はっきりしません。'],
  ['Nt', '古い高地', 'Nectarian Terra', 'high', 1, `やや荒れた高地です。${MIXED}`],
  ['Ntp', '放出物をかぶった高地', 'Nectarian Terra-Mantling and Plains', 'low', 1, '古い盆地や大きなクレーターの放出物が、波打つ地面をおおっています。'],
  ['pNb', 'いちばん古い盆地', 'pre-Nectarian Basin', 'basin', 0, '環の山やふちが、くずれて低くなっています。'],
  ['pNbm', 'いちばん古い盆地の山', 'pre-Nectarian Basin Massif', 'basin', 0, '盆地ができたときに持ち上がった大きな岩の山が、弧を描いて並んでいます。'],
  ['pNc', 'いちばん古いクレーター', 'pre-Nectarian Crater', 'crater', 0, 'ふちは途切れとぎれで、丸くなった一部だけが残っています。'],
  ['pNt', 'いちばん古い高地', 'pre-Nectarian Terra', 'high', 0, `くずれたクレーターのふちが残る、険しい高地です。${MIXED}`],
];

// ------------------------------------------------------------
// 火星
// ------------------------------------------------------------
const MARS: readonly Row[] = [
  ['mAl', '氷まじりのちりの平原', 'Middle Amazonian lowland unit', 'low', 6, '風で運ばれて積もった、氷を含む細かいちりです。厚さは数十mです。'],
  ['lHl', '北の低い平原', 'Late Hesperian lowland unit', 'low', 4, '川や湖や海が運んだ土砂と、まわりの高地からくずれた物です。溶岩もまざっているとみられます。'],
  ['AHi', 'クレーターと放出物', 'Amazonian and Hesperian impact unit', 'crater', [3, 7], '衝突でめくれ、飛び散り、くだけた岩です。一部は、溶けて固まった岩です。'],
  ['lApc', '夏も残る白い氷', 'Late Amazonian polar cap unit', 'ice', 7, '北は水の氷で厚さ2 mほど、南はおもに二酸化炭素の氷で10 mほどまでです。ふちの形は、毎年変わります。'],
  ['lApd', '極の砂丘', 'Late Amazonian polar dunes unit', 'ice', 7, '風が集めた暗い砂の丘で、北の極冠を囲んでいます。石膏などの硫酸塩が見つかっています。'],
  ['Apu', '積み重なった氷の層', 'Amazonian polar undivided unit', 'ice', [5, 7], '極冠をつくる、水の氷の層です。ちりが少しまざり、厚さが1,000 mを超える所もあります。'],
  ['Ap', '南極の近くの氷', 'Amazonian polar unit', 'ice', [5, 7], 'ほとんどが水の氷で、厚さは1,000 mに達します。深い穴が、たくさんあいています。'],
  ['Hp', '古い氷の平原', 'Hesperian polar unit', 'ice', [3, 4], '南の極冠のまわりに広がる、古い水の氷の層です。厚さは数百mです。'],
  ['Hpu', '北の極冠の土台', 'Hesperian polar undivided unit', 'ice', [3, 4], '水の氷と、細かい砂やちりが、ほぼ半分ずつの層です。'],
  ['Hpe', '極の近くの円すいの丘', 'Hesperian polar edifice unit', 'ice', [3, 4], '氷を多く含む丘です。噴き出したのが、氷か、泥か、溶岩かは、分かっていません。'],
  ['eAb', '盆地の新しい堆積物', 'Early Amazonian basin unit', 'basin', 5, '湖や洪水が運んだ物とみられます。ユートピア平原のまん中と、ヘラス平原の西にあります。'],
  ['lHb', 'ヘラス平原の底の堆積物', 'Late Hesperian basin unit', 'basin', 4, '風や湖が運んだ物か、火山灰です。氷を多く含み、厚さは数百mです。'],
  ['eHb', 'ヘラス平原の東の堆積物', 'Early Hesperian basin unit', 'basin', 3, '風や湖が運んだ物か、火山の物が、盆地を埋めました。そのあと、川に削られています。'],
  ['HNb', '盆地を埋めた古い堆積物', 'Hesperian and Noachian basin unit', 'basin', [0, 4], '風や湖が運んだ物か、火山の物です。アルギル平原の曲がった尾根は、昔の川か、氷河の下の流れの跡とみられます。'],
  ['lAv', 'いちばん若い溶岩の平原', 'Late Amazonian volcanic unit', 'lava', 7, '割れ目などから、大量にあふれた溶岩です。ほとんど傷んでおらず、クレーターも、わずかです。'],
  ['lAvf', '若い火口と溶岩流', 'Late Amazonian volcanic field unit', 'lava', 7, '割れ目や低い火山と、そこから数十km流れた溶岩です。ほとんど傷んでいません。'],
  ['Av', '若い溶岩の平原', 'Amazonian volcanic unit', 'lava', [5, 7], 'エリシウム山などから流れた、でこぼこの溶岩です。'],
  ['AHv', 'タルシスなどの溶岩', 'Amazonian and Hesperian volcanic unit', 'lava', [3, 7], '数百kmも流れた溶岩が、何枚も重なっています。合わせた厚さは、数kmになる所もあります。'],
  ['lHv', '溶岩の平原', 'Late Hesperian volcanic unit', 'lava', 4, 'タルシスのまわりなどで、割れ目や火口から、大量にあふれた溶岩です。'],
  ['lHvf', '低い火山と溶岩流', 'Late Hesperian volcanic field unit', 'lava', 4, '低い火山や割れ目の集まりと、そこから流れ出た溶岩です。'],
  ['eHv', '古い溶岩の平原', 'Early Hesperian volcanic unit', 'lava', 3, '大シルチス高原などに広がる溶岩です。あとから押し縮められて、しわのような尾根ができました。'],
  ['lNv', 'とても古い溶岩の平原', 'Late Noachian volcanic unit', 'lava', 2, 'くずれかけた溶岩と、火山からの砕けた岩です。'],
  ['Ave', '巨大な火山', 'Amazonian volcanic edifice', 'lava', [5, 7], 'オリンポス山など、5つの大きな火山です。溶岩が何枚も重なり、頂上は、落ち込んでくぼんでいます。'],
  ['Hve', '古い火山', 'Hesperian volcanic edifice unit', 'lava', [3, 4], '溶岩と火山灰などが重なった山です。頂上が落ち込んだり、水に削られたりした所もあります。'],
  ['Nve', 'とても古い火山', 'Noachian volcanic edifice unit', 'lava', [0, 2], '形のくずれた火山です。クレーターが、たくさんあります。'],
  ['lAa', '氷河が残した土手', 'Late Amazonian apron unit', 'apron', 7, '大きな火山の北西側に、昔の氷河が置いていった岩や砂です。筋が何本も並んでいます。'],
  ['Aa', '地すべりの跡', 'Amazonian apron unit', 'apron', [5, 7], 'オリンポス山のふもとと、マリネリス峡谷の壁から、くずれ落ちた物です。厚さは1,000 mに達します。'],
  ['ANa', '氷を含む斜面の土砂', 'Amazonian and Noachian apron unit', 'apron', [0, 7], '古い岩の丘のまわりに、氷を多く含む土砂が、すそ野のように広がっています。'],
  ['AHtu', '風に削られた細かい土', 'Amazonian and Hesperian transition undivided unit', 'mix', [3, 7], '風で運ばれた細かい土か、火山灰です。風に削られて、細長い尾根が並んでいます。'],
  ['Htu', '硫酸塩を含む層', 'Hesperian transition undivided unit', 'mix', [3, 4], '風で運ばれた細かい土か、火山灰の層です。水に削られた跡と、水を含む硫酸塩があります。'],
  ['lHt', '高地のふちの平らな土地', 'Late Hesperian transition unit', 'mix', 4, 'くずれた土砂と、川や湖が運んだ物です。溶岩がまざる所もあります。'],
  ['eHt', '高地のふちの波打つ土地', 'Early Hesperian transition unit', 'mix', 3, 'くずれた土砂と、川や湖が運んだ物です。溶岩も、まざっているかもしれません。'],
  ['Ht', 'くずれた大地(カオス)', 'Hesperian transition unit', 'mix', [3, 4], '地面が落ち込み、割れた岩のかたまりと、土砂がまざった所です。'],
  ['Hto', '大洪水の跡', 'Hesperian transition outflow unit', 'mix', [3, 4], '高地の岩を一気に削った、大洪水の土砂です。中州のように、もとの岩が残る所もあります。'],
  ['HNt', '丘の散らばる土地', 'Hesperian and Noachian transition unit', 'mix', [0, 4], '古い高地のかけらの丘と、そこからくずれた土砂です。高地と低地の境にあります。'],
  ['HNhu', '明るい層の重なる土地', 'Hesperian and Noachian highland undivided unit', 'high', [0, 4], '堆積・火山・衝突の物の、もろくて細かい層です。水を含む硫酸塩が見つかっています。'],
  ['Nhu', '峡谷の壁に見える層', 'Noachian highland undivided unit', 'high', [0, 2], '堆積・衝突・火山の物が重なった、厚い層です。おもに、マリネリス峡谷の壁に見えています。'],
  ['eHh', 'なだらかな高い平原', 'Early Hesperian highland unit', 'high', 3, '衝突・火山・風・水が運んだ物の、まざった平原です。'],
  ['lNh', '高地のくぼみの平原', 'Late Noachian highland unit', 'high', 2, '高地の低い所を埋めた、衝突・火山・川などの物です。'],
  ['mNh', 'クレーターの多い高地', 'Middle Noachian highland unit', 'high', 1, '火星でいちばん広い単元です。衝突・火山・川などの物がまざり、谷が刻まれています。'],
  ['eNh', 'いちばん古い高地', 'Early Noachian highland unit', 'high', 0, 'とても険しい、クレーターだらけの土地です。衝突・火山・川などの物が、ひどくくずれています。'],
  ['Nhe', '高地の古い山', 'Noachian highland edifice unit', 'high', [0, 2], 'おもに、形のくずれた古い火山とみられます。'],
  ['mNhm', 'アルギルなどを囲む山', 'Middle Noachian highland massif unit', 'high', 1, '盆地をつくった大きな衝突で持ち上がった、昔の地殻の岩です。'],
  ['eNhm', 'ヘラスを囲む山', 'Early Noachian highland massif unit', 'high', 0, 'ヘラス平原をつくった大きな衝突で持ち上がった、できはじめのころの地殻の岩です。'],
];

// ------------------------------------------------------------
// 水星
// ------------------------------------------------------------
const MERCURY: readonly Row[] = [
  ['pi', 'クレーターの間の平原', 'Intercrater plains material', 'high', [0, 1], '大きくて古いクレーターの間に広がる、波打つ土地です。古い放出物か、溶岩とみられます。'],
  ['psi', '中くらいに古い平原', 'Intermediate plains material', 'high', [1, 2], '低い所や、古いクレーターの底を埋めています。古い溶岩か、衝突で溶けた岩や放出物とみられます。'],
  ['pc', 'クレーターのある平原', 'Cratered plains material', 'high', [1, 2], 'なめらかな平原より、クレーターが多い平原です。溶岩か、飛び散った岩くずとみられます。'],
  ['ps', 'なめらかな平原', 'Smooth plains material', 'lava', [2, 3], 'クレーターの少ない、平らな平原です。月の海のような溶岩とみられ、広い物は、約36億年前までにできました。'],
  ['pvs', 'とてもなめらかな平原', 'Very smooth plains material', 'lava', [3, 4], '新しいクレーターの底にあります。衝突で溶けた岩と、落ちてきた岩くずとみられます。'],
  ['pl', 'すじのある平原', 'Lineated plains material', 'high', [1, 2], 'カロリス盆地より古い、盆地や大きなクレーターの放出物とみられます。'],
  ['h', '丘のある暗い平原', 'Hilly plains material', 'mix', [1, 2], 'カロリス盆地か、もっと古い盆地の放出物かもしれません。'],
  ['ph', '小さな丘の散らばる平原', 'Hummocky plains material', 'mix', 2, 'カロリス盆地のちょうど裏側にある、クレーターの底です。幅2 kmほどの丘が散らばっています。'],
  ['pu', '区分できない平原', 'Plains material, undivided', 'none', null, '太陽が高い時刻の写真しかなく、どの平原か分けられていません。'],
  ['ptu', '区分できない土地', 'Plains and terra material, undivided', 'none', null, '太陽が高い時刻の写真しかなく、地形が見分けられていません。'],
  ['hl', '丘と溝の土地', 'Hilly and lineated material', 'mix', 2, 'カロリス盆地のちょうど裏側で、幅5〜10 kmの丘が並びます。衝突の揺れが集まって、地面を壊したとみられます。'],
  ['tr', '荒れた土地', 'Rough terra material', 'mix', null, 'とてもでこぼこした、高い土地です。おもに、若くて大きなクレーターの放出物とみられます。'],
  ['m', 'とても古い盆地の山', 'Massif material', 'basin', 0, 'とても古い盆地の環の、名残の山です。'],
  ['d', '暗い物', 'Dark material', 'lava', null, '小さくて暗い所です。玄武岩の溶岩か、火山の噴出物とみられます。'],
  ['cfp', 'カロリス盆地の底', 'Caloris floor plains material', 'lava', [2, 3], '溶岩か、衝突で溶けた岩とみられます。底が沈んで尾根が、そのあと持ち上がって割れ目ができました。'],
  ['cm', 'カロリス盆地のふちの山', 'Caloris Montes formation', 'basin', 2, '衝突で持ち上がった岩で、高さ1〜2 km、長さ10〜50 kmの山が並びます。'],
  ['cn', 'カロリス盆地の山の間', 'Nervo formation', 'basin', 2, 'ふちの山の間や上にあります。落ちてきた岩くずと、溶けた岩のまざった物とみられます。'],
  ['co', 'カロリス盆地の放出物', 'Odin formation', 'basin', 2, '幅1〜2 kmの丘が散らばっています。盆地の深い所から飛び出した、岩のかたまりかもしれません。'],
  ['com', 'カロリス盆地の遠い放出物', 'Odin formation (mantling preexisting terrain)', 'basin', 2, '幅3〜8 kmの丘が、古い地面をおおっています。盆地のふちから1,200 kmの所まであります。'],
  ['cvl', 'カロリス盆地の尾根と溝', 'Van Eyck formation, lineated facies', 'basin', 2, '盆地から放射状に、長い尾根と溝が伸びています。放出物と、飛び散った岩が落ちた跡です。'],
  ['cvs', 'カロリス盆地の二次クレーター', 'Van Eyck formation, secondary-crater facies', 'basin', 2, 'カロリス盆地から遠くへ飛んだ岩が、落ちてできたクレーターの列や集まりです。'],
  ['brl', 'ベートーベン盆地の放出物', 'Beethoven basin rim material', 'basin', [1, 2], '東と南東へ、600 kmの所まで広がっています。西側には、ほとんどありません。'],
  ['trl', 'トルストイ盆地の放出物', 'Tolstoj basin rim material', 'basin', 1, '放射状の筋や溝のある放出物で、衝突でくだけた岩と、溶けた岩です。'],
  ['drl', 'ドストエフスキー盆地の放出物', 'Dostoevskij basin rim material', 'basin', 0, '盆地のふちと放出物です。この盆地は、水星の盆地の中でも、とても古い物の一つです。'],
  ['rrl', 'ラファエロ盆地の放出物', 'Material of Raphael basin', 'basin', 1, '盆地のふちと放出物です。'],
  ['c1', 'いちばん古いクレーター', 'Material of degraded craters', 'crater', 0, 'ふちは低く、途切れとぎれです。底は、平原の物で埋められています。'],
  ['c2', '古いクレーター', 'Material of subdued craters', 'crater', 1, 'ふちが、丸く低くなっています。まわりの放出物の筋は、もう見えません。'],
  ['c3', '中くらいに古いクレーター', 'Material of modified craters', 'crater', 2, 'ふちは丸くなっていますが、つながっています。底は平らで、多くは平原の物に埋められています。'],
  ['c4', 'やや新しいクレーター', 'Material of fresh but slightly modified craters', 'crater', 3, 'ふちが、少しだけ丸くなっています。明るい筋は、ふつう見えません。'],
  ['c5', '新しいクレーター', 'Material of very fresh craters', 'crater', 4, 'ふちの形が、とても鋭いクレーターです。明るい筋(光条)が伸びています。'],
  ['cr2', '古いクレーターの放出物', 'Radial-ejecta material and secondaries outside c2', 'crater', 1, RAYED],
  ['cr3', '中くらいに古い放出物', 'Radial-ejecta material and secondaries outside c3', 'crater', 2, RAYED],
  ['cr4', 'やや新しい放出物', 'Radial-ejecta material and secondaries outside c4', 'crater', 3, RAYED],
  ['cr5', '新しい放出物', 'Radial-ejecta material and secondaries outside c5', 'crater', 4, RAYED],
  ['cu', '時代の分からないクレーター', 'Crater material, undivided', 'crater', null, '元の図で、新しさの段階が決められていないクレーターや、中央の山です。'],
  ['cg', '埋もれたクレーター', 'Material of ghost craters', 'crater', [0, 2], '平原の物にほとんど埋もれて、ふちの輪だけが見えるクレーターです。'],
  ['cs', '二次クレーター', 'Secondary crater material, undivided', 'crater', null, '衝突で飛び散った岩が、落ちてできたクレーターの列や集まりです。どの衝突の物かは、はっきりしません。'],
];

// ------------------------------------------------------------
// イオ・エウロパ・ガニメデ
// ------------------------------------------------------------
const IO: readonly Row[] = [
  ['Pby', '黄色い平原', 'Yellow bright plains material', 'ice', 1, '溶岩が、火山灰に埋もれ、火山のガスが凍った霜に、おおわれています。黄色は、硫黄の色です。'],
  ['Pbw', '白い平原', 'White bright plains material', 'ice', 1, '溶岩と火山灰の上に、二酸化硫黄の雪や霜が、厚く積もっています。'],
  ['Prb', '赤茶色の平原', 'Red-brown plains material', 'ice', 1, '緯度30度より極の側に多くあります。表面の硫黄が、放射線で変わった色とみられます。'],
  ['Pl', '段になった高台', 'Layered plains material', 'high', 1, 'がけに囲まれた台地です。がけは、地すべりや地面の動きでできました。高さは、6 kmまでです。'],
  ['Fd', '暗い溶岩流', 'Dark flow material', 'lava', 3, '黒くて新しい溶岩です。マグネシウムや鉄の多い、とても熱い岩が溶けた物とみられます。'],
  ['Fb', '明るい溶岩流', 'Bright flow material', 'lava', 3, '溶けた硫黄が流れた物か、冷えた溶岩に、硫黄の多い物がかぶさった所です。'],
  ['Fu', '古い溶岩流', 'Undivided flow material', 'lava', 2, '灰や霜をかぶって、ふちがぼやけています。硫黄の溶岩か、岩の溶岩かは、分かっていません。'],
  ['PFd', '暗いパテラの底', 'Dark patera floor material', 'apron', 3, '火山のくぼ地の底にある、黒くて温かい溶岩です。一部は、溶岩の湖かもしれません。'],
  ['PFb', '明るいパテラの底', 'Bright patera floor material', 'apron', 3, '火山のくぼ地の底にある、硫黄を含む溶岩か、冷えた溶岩をおおう硫黄や二酸化硫黄です。'],
  ['PFu', '古いパテラの底', 'Undivided patera floor material', 'apron', 2, '火山のくぼ地の底を埋めた、古い溶岩です。何の溶岩かは、分かっていません。'],
  ['Tb', '火山のドーム', 'Bright tholus material', 'mix', 2, '円い火山で、高さはふつう1〜2 kmより低く、頂上に穴があります。'],
  ['Ml', 'すじのある山', 'Lineated mountain material', 'high', 0, '地面が断層で持ち上がってできた山です。火山ではありません。'],
  ['Mm', 'くずれた山', 'Mottled mountain material', 'high', 0, 'すじのある山が、地すべりなどで、くずれた物です。'],
  ['Mu', '区分できない山', 'Undivided mountain material', 'high', 0, '地殻のかたまりが、持ち上がった山です。写真が粗く、くわしくは分かりません。'],
];

const EUROPA: readonly Row[] = [
  ['pr', '尾根の平原', 'Regional plains material', 'ice', 0, '尾根と溝が、何重にも交わっています。もとからある氷の地殻が、くり返し、ひびわれて動きました。'],
  ['b', '帯', 'Band material', 'basin', 1, '氷の地殻が左右に引き裂かれ、幅15〜60 kmに広がった所です。両側を合わせると、もとの模様がつながる所もあります。'],
  ['chl', '暗いカオス', 'Low-relative-brightness chaos material', 'mix', 2, '割れた氷のかたまりが、暗い地に散らばっています。地下からの働きとみられますが、しくみは分かっていません。'],
  ['chm', 'まだらなカオス', 'Mottled chaos material', 'mix', 2, '割れた氷のかたまりと、その間の物が、同じくらいずつあります。明るさは、場所によって違います。'],
  ['chh', '明るいカオス', 'High-relative-brightness chaos material', 'mix', 2, '角ばった大きな氷のかたまりが多く、間の物は少しです。'],
  ['chM', '盛り上がったカオス', 'Moytura chaos material', 'mix', 2, 'まわりより高く、なめらかです。この1か所だけで、下から持ち上げられたのかもしれません。'],
  ['c', 'クレーター', 'Crater material', 'crater', [1, 2], '小天体がぶつかった穴です。平らな物や、輪が何重にもある物があります。'],
  ['ce', 'クレーターの放出物', 'Continuous crater-ejecta material', 'crater', [1, 2], '衝突で飛び散って積もった、丸みのあるかたまりです。クレーターの半径の5倍ほどの所まであります。'],
  ['cpre', 'プイスの放射状の放出物', 'Pwyll radial crater-ejecta material', 'crater', 2, 'クレーターのプイスから、明るい物が筋になって広がっています。'],
  ['cpr', 'プイスの光条', 'Pwyll crater-ray material', 'crater', 2, 'クレーターのプイスから、半径の10倍より遠くへ飛んだ、明るい物です。'],
];

const YOUNG = 'まわりの明るい土地を切っている、新しいほうです。';
const MIDDLE = 'もっと新しい土地に切られ、もっと古い土地を切っています。';
const OLD = 'ほかの明るい土地に切られている、古いほうです。';
const GROOVED = '氷の地殻が引き伸ばされて、溝が何本も並びました。';
const SMOOTH = '細いすじのある、なめらかな土地です。地下から出た、きれいな氷かもしれません。';
const BLEND = '溝の土地となめらかな土地が、細かくまざっています。';
const GANYMEDE: readonly Row[] = [
  ['dc', '暗いクレーターの土地', 'Dark cratered material', 'high', 0, '残っている中で、いちばん古い地面です。氷が抜けて残った、暗い物におおわれています。'],
  ['dl', '暗いすじの土地', 'Dark lineated material', 'high', 1, '暗い土地が、引き伸ばされて、断層の溝で刻まれました。'],
  ['d', '暗い土地(区分なし)', 'Dark undivided material', 'high', [0, 1], '写真が粗くて、くわしく分けられていない、暗い土地です。'],
  ['r', '網目の土地', 'Reticulate material', 'mix', 1, '2組の溝が、ほぼ直角に交わっています。明るい土地と暗い土地が、2つの向きにゆがみました。'],
  ['lg1', '溝の土地(古い)', 'Old light grooved material', 'basin', 1, `${GROOVED}${OLD}`],
  ['lg2', '溝の土地(中くらい)', 'Intermediate light grooved material', 'basin', 2, `${GROOVED}${MIDDLE}`],
  ['lg3', '溝の土地(新しい)', 'Young light grooved material', 'basin', 3, `${GROOVED}${YOUNG}`],
  ['ls1', 'なめらかな土地(古い)', 'Old light subdued material', 'ice', 1, `${SMOOTH}${OLD}`],
  ['ls2', 'なめらかな土地(中くらい)', 'Intermediate light subdued material', 'ice', 2, `${SMOOTH}${MIDDLE}`],
  ['ls3', 'なめらかな土地(新しい)', 'Young light subdued material', 'ice', 3, `${SMOOTH}${YOUNG}`],
  ['li1', '入りまじる土地(古い)', 'Old light irregular material', 'none', 1, `${BLEND}${OLD}`],
  ['li2', '入りまじる土地(中くらい)', 'Intermediate light irregular material', 'none', 2, `${BLEND}${MIDDLE}`],
  ['li3', '入りまじる土地(新しい)', 'Young light irregular material', 'none', 3, `${BLEND}${YOUNG}`],
  ['l', '明るい土地(区分なし)', 'Light undivided material', 'none', [1, 3], '写真が粗くて、溝があるか、なめらかかを、分けられていません。'],
  ['p', '平らな円い跡(パリンプセスト)', 'Palimpsest material', 'crater', [0, 4], '大きなクレーターが、やわらかい氷の上で平らになった跡です。地下が、いまより熱かったころの物です。'],
  ['pi', '円い跡のまん中', 'Palimpsest interior plains material', 'crater', [0, 4], '衝突のあとに、地下からしみ出した、やわらかい氷です。'],
  ['br', 'ギルガメシュ盆地のふちと中', 'Rugged basin material', 'crater', 4, 'くずれたふちと、内側の山です。ガニメデで、暗い土地の時代よりあとの、いちばん大きな衝突の跡です。'],
  ['bs', 'ギルガメシュ盆地の放出物', 'Smooth basin material', 'crater', 4, 'ギルガメシュ盆地のまわりに積もった、なめらかな放出物です。'],
  ['bi', 'ギルガメシュ盆地のまん中', 'Basin interior plains material', 'crater', 4, '衝突のあとに、地下からしみ出した、やわらかい氷の低いドームです。'],
  ['c1', 'くずれたクレーター', 'Degraded crater material', 'crater', [0, 4], '明るい筋も、まわりの放出物も見えません。いちばん古くて、くずれたクレーターです。'],
  ['c2', 'ややくずれたクレーター', 'Partially degraded crater material', 'crater', 4, 'まわりの放出物は残っていますが、明るい筋はありません。'],
  ['c3', '新しいクレーター', 'Fresh crater material', 'crater', 4, 'まわりより明るく、筋がはっきり見えます。'],
  ['cu', '区分できないクレーター', 'Undivided crater material', 'crater', [0, 4], '写真が粗くて、新しさを分けられていません。'],
];

// 全表面に占める割合(%)。上の表と同じ順
const AREA: Record<Rocky, string> = {
  moon: '1.87 0.00 0.07 2.86 0.00 0.21 2.47 0.47 1.52 0.05 0.39 2.93 4.38 0.66 0.06 0.19 0.77 0.53 0.19 0.05 1.37 0.77 12.51 0.01 0.79 1.66 4.72 3.78 0.93 0.36 0.73 0.50 5.36 0.99 1.63 0.05 0.91 3.20 0.67 1.16 8.76 0.56 0.40 13.19 1.01 2.40 0.95 6.95 3.99',
  mars: '2.07 11.05 5.46 0.48 0.21 1.38 0.15 0.84 0.02 0.18 0.38 0.63 0.27 0.41 2.35 0.22 1.45 9.12 1.65 0.30 4.00 1.54 0.57 0.26 0.14 0.20 0.69 0.26 1.52 0.51 1.62 2.54 0.63 0.89 1.99 0.69 1.11 1.25 5.81 22.29 10.07 0.15 1.29 1.34',
  mercury: '11.79 4.14 0.96 8.25 0.15 0.13 0.07 0.02 0.09 3.27 0.33 0.28 0.02 0.00 0.58 0.20 0.17 0.75 0.29 0.55 0.04 0.61 0.39 0.39 0.10 0.91 1.90 3.29 2.32 0.57 0.10 1.17 1.86 0.68 0.13 0.04 0.12',
  io: '17.93 8.94 33.14 4.67 2.87 4.71 20.19 0.51 0.41 1.54 0.13 1.58 0.19 1.43',
  europa: '54.33 3.66 15.86 17.53 5.31 0.59 0.04 0.74 0.52 0.34',
  ganymede: '23.32 2.40 6.77 0.45 2.41 5.65 5.17 7.75 5.02 3.73 2.27 1.15 0.13 25.99 1.70 0.04 0.54 0.35 0.02 1.92 2.05 0.85 0.33',
};

const unitsOf = (at: Rocky, rows: readonly Row[]): Unit[] => {
  const shares = AREA[at].split(' ').map(Number);
  return rows.map(([code, name, latin, origin, span, what], i) => {
    const [first, last] = span === null ? [null, null] : typeof span === 'number' ? [span, span] : span;
    return { code, name, latin, origin, first, last, what, area: shares[i] };
  });
};
const order = (names: readonly string[]): Era[] => names.map((name) => ({ name, latin: '', from: [] }));

export const SHEETS: Readonly<Record<Rocky, Sheet>> = {
  moon: {
    at: 'moon',
    kin: [
      { origin: 'lava', name: '溶岩(海)', how: '地下からあふれた溶岩や、火山の噴出物です。低い所を埋めて、「海」と呼ばれる、暗い平原になりました。' },
      { origin: 'crater', name: 'クレーター', how: '小天体がぶつかった穴と、まわりに飛び散った物です。' },
      { origin: 'low', name: '明るい平原', how: '大きな衝突で飛んできた物が、低い所を埋めた平原です。' },
      { origin: 'basin', name: '巨大な盆地', how: '特に大きな衝突で、持ち上がった山と、飛び散った物です。' },
      { origin: 'high', name: '高地', how: 'もとの地殻がくだけて、盆地やクレーターの放出物と、まざった土地です。' },
    ],
    eras: [
      { name: '先ネクタリス代', latin: 'pre-Nectarian', from: [] }, { name: 'ネクタリス代', latin: 'Nectarian', from: [3.92] },
      { name: '前期インブリウム代', latin: 'Early Imbrian', from: [3.85] }, { name: '後期インブリウム代', latin: 'Late Imbrian', from: [3.8] },
      { name: 'エラトステネス代', latin: 'Eratosthenian', from: [3.2] }, { name: 'コペルニクス代', latin: 'Copernican', from: [1.1] },
    ],
    models: ['Wilhelms 1987'],
    units: unitsOf('moon', MOON),
    title: 'Unified Geologic Map of the Moon', by: 'Fortezzo・Spudis・Harrel 2020', scale: '500万分の1', from: 'アポロ時代からの6枚の図を、月周回衛星の写真と標高に合わせて、つなぎ直した物',
    url: 'https://www.hou.usra.edu/meetings/lpsc2020/pdf/2760.pdf',
    note: '年代は、アポロなどが持ち帰った岩の年齢と、クレーターの数を、結びつけて決めました。11億年前という境は、特に不確かです。',
  },
  mars: {
    at: 'mars',
    kin: [
      { origin: 'lava', name: '火山と溶岩', how: '火山と、そこや割れ目からあふれた溶岩です。' },
      { origin: 'ice', name: '極の氷', how: '水や二酸化炭素の氷に、ちりや砂のまざった層です。' },
      { origin: 'low', name: '北の低地', how: '川や海や風が運んだ物が、広く積もった平原です。' },
      { origin: 'basin', name: '盆地を埋めた物', how: '大きな衝突でできた盆地に、風や湖が運んだ物や、火山の物が積もりました。' },
      { origin: 'apron', name: '斜面の土砂', how: '地すべりや氷河が、斜面の下へ運んだ物です。' },
      { origin: 'mix', name: '高地のふち', how: '高地と低地の境で、くずれた土砂や、水や風が運んだ物がまざっています。' },
      { origin: 'crater', name: 'クレーター', how: 'ヘスペリア代からあとの衝突の跡です。もっと古いクレーターは、まわりの土地に含めてあります。' },
      { origin: 'high', name: '高地', how: 'クレーターの多い、古い土地です。衝突・火山・水が運んだ物が、まざっています。' },
    ],
    eras: [
      { name: '前期ノアキス代', latin: 'Early Noachian', from: [] }, { name: '中期ノアキス代', latin: 'Middle Noachian', from: [3.96, 3.94] },
      { name: '後期ノアキス代', latin: 'Late Noachian', from: [3.85, 3.83] }, { name: '前期ヘスペリア代', latin: 'Early Hesperian', from: [3.56, 3.71] },
      { name: '後期ヘスペリア代', latin: 'Late Hesperian', from: [3.39, 3.61] }, { name: '前期アマゾニア代', latin: 'Early Amazonian', from: [3.24, 3.37] },
      { name: '中期アマゾニア代', latin: 'Middle Amazonian', from: [1.03, 1.23] }, { name: '後期アマゾニア代', latin: 'Late Amazonian', from: [0.274, 0.328] },
    ],
    models: ['Hartmann', 'Neukum'],
    units: unitsOf('mars', MARS),
    title: 'Geologic Map of Mars (SIM 3292)', by: 'Tanaka ほか 2014', scale: '2,000万分の1', from: 'マーズ・グローバル・サーベイヤーや、2001マーズ・オデッセイなどの、標高と写真',
    url: 'https://pubs.usgs.gov/sim/3292/',
    note: '年代は、月の岩の年齢から求めた、クレーターの増え方を、火星に当てはめた値です。2つの決め方があり、ここでは、両方が入る幅を書きました。',
  },
  mercury: {
    at: 'mercury',
    kin: [
      { origin: 'lava', name: 'なめらかな平原', how: 'おもに溶岩とみられる、若い平原です。一部は、衝突で溶けた岩かもしれません。' },
      { origin: 'high', name: '古い平原', how: 'クレーターの多い平原です。溶岩か、大きな衝突の放出物とみられます。' },
      { origin: 'crater', name: 'クレーター', how: '小天体がぶつかった穴と、まわりに飛び散った物です。直径30 kmより大きい物だけを載せてあります。' },
      { origin: 'basin', name: '巨大な盆地', how: 'カロリス盆地などの、特に大きな衝突で、持ち上がった山と、飛び散った物です。' },
      { origin: 'mix', name: '丘と溝の土地', how: 'おもに、カロリス盆地のちょうど裏側にある、壊れた地面です。' },
      { origin: 'none', name: '区分できない所', how: '写真の光の向きが悪く、地形が見分けられていない所です。' },
    ],
    eras: [
      { name: '先トルストイ代', latin: 'pre-Tolstojan', from: [] }, { name: 'トルストイ代', latin: 'Tolstojan', from: [3.7, 3.9] },
      { name: 'カロリス代', latin: 'Calorian', from: [3.1, 3.7] }, { name: 'マンスール代', latin: 'Mansurian', from: [0.85, 1.7] },
      { name: 'カイパー代', latin: 'Kuiperian', from: [0.13, 0.28] },
    ],
    models: ['Le Feuvre・Wieczorek 2011', 'Marchi ほか 2009'],
    units: unitsOf('mercury', MERCURY),
    title: 'Geologic maps of Mercury (I-1199 など9枚)', by: 'Schaber・McCauley ほか 1980〜1990', scale: '500万分の1', from: '1974〜1975年に、マリナー10号が撮った写真',
    url: 'https://pubs.usgs.gov/imap/1199/plate-1.pdf',
    note: 'マリナー10号が写した、半分足らずだけの地質図です。メッセンジャーの写真による全体の地質図は、作っている研究者がいますが、公開されたデータは見つかりませんでした。年代は、岩を持ち帰っていないので、決め方によって大きく違います。',
    gap: 'この図に入っていない所です。図のもとになったマリナー10号は、水星の半分足らずしか写していません。',
  },
  io: {
    at: 'io',
    kin: [
      { origin: 'lava', name: '溶岩流', how: '火山から流れ出た、岩や硫黄の溶岩です。' },
      { origin: 'apron', name: 'パテラの底', how: 'パテラは、火山のくぼ地です。底に、溶岩がたまっています。' },
      { origin: 'mix', name: '火山のドーム', how: '噴火でできた、低い円い山です。' },
      { origin: 'ice', name: '平原', how: '溶岩と火山灰に、二酸化硫黄や硫黄の霜が積もった、広い土地です。' },
      { origin: 'high', name: '山と高台', how: '地殻が押されて、断層で持ち上がった山や、その名残の台地です。' },
    ],
    eras: order(['1: 山', '2: 平原と高台', '3: 古い溶岩とドーム', '4: 新しい溶岩']),
    models: [],
    units: unitsOf('io', IO),
    title: 'Geologic Map of Io (SIM 3168)', by: 'Williams ほか 2011', scale: '1,500万分の1', from: 'ボイジャー1号・2号と、ガリレオの写真',
    url: 'https://pubs.usgs.gov/sim/3168/',
    note: '順番は、おもな重なり方から分けた物です。どの土地も、いまもでき続けているとみられます。火山がいま降らせている、赤や黄色や白の積もり物は、この図では、下の土地の色で塗ってあります。',
    gap: '写真がないか粗いので、図に描かれていない所です。',
  },
  europa: {
    at: 'europa',
    kin: [
      { origin: 'ice', name: '尾根の平原', how: '尾根と溝におおわれた、いちばん古い氷の地面です。' },
      { origin: 'basin', name: '帯', how: '氷の地殻が引き裂かれて、広がった所です。' },
      { origin: 'mix', name: 'カオス', how: '氷の地面が、ばらばらに割れて動いた所です。' },
      { origin: 'crater', name: 'クレーター', how: '小天体がぶつかった穴と、飛び散った物です。' },
    ],
    eras: order(['第1期(古い)', '第2期', '第3期(新しい)']),
    models: [],
    units: unitsOf('europa', EUROPA),
    title: 'Global Geologic Map of Europa (SIM 3513)', by: 'Leonard・Patthoff・Senske 2024', scale: '1,500万分の1', from: 'ボイジャー2号と、ガリレオの写真',
    url: 'https://pubs.usgs.gov/sim/3513/',
    note: '時代は、重なり方から決めた順番です。写真が粗い所が多く、細い尾根や、小さなカオスは、この図では塗り分けていません。',
    gap: '写真がないか粗いので、図に描かれていない所です。',
  },
  ganymede: {
    at: 'ganymede',
    kin: [
      { origin: 'high', name: '暗い土地', how: 'クレーターの多い、いちばん古い地面です。' },
      { origin: 'mix', name: '網目の土地', how: '2つの向きにゆがんで、溝が交わった土地です。' },
      { origin: 'basin', name: '溝の土地', how: '氷の地殻が引き伸ばされて、溝が並んだ、明るい土地です。' },
      { origin: 'ice', name: 'なめらかな土地', how: '地下から出た氷が、広がったかもしれない、明るい土地です。' },
      { origin: 'none', name: '明るい土地(その他)', how: '溝となめらかな所が入りまじる土地と、写真が粗くて分けられない土地です。' },
      { origin: 'crater', name: '衝突の跡', how: '小天体がぶつかった穴や盆地と、平らになった円い跡です。直径30 kmより大きい物だけを載せてあります。' },
    ],
    eras: [
      { name: 'ニコルソン代', latin: 'Nicholsonian', from: [] }, { name: 'ハルパギア代(前半)', latin: 'Harpagian, early part', from: [] },
      { name: 'ハルパギア代(中ごろ)', latin: 'Harpagian, middle part', from: [] }, { name: 'ハルパギア代(後半)', latin: 'Harpagian, later part', from: [] },
      { name: 'ギルガメシュ代', latin: 'Gilgameshan', from: [] },
    ],
    models: [],
    units: unitsOf('ganymede', GANYMEDE),
    title: 'Global Geologic Map of Ganymede (SIM 3237)', by: 'Collins ほか 2013', scale: '1,500万分の1', from: 'ボイジャー1号・2号と、ガリレオの写真',
    url: 'https://pubs.usgs.gov/sim/3237/',
    note: '時代は、どちらがどちらを切っているかで決めた順番です。離れた土地どうしでは、前後が入れ替わることもあります。',
  },
};
export const sheetOf = (kind: BodyKind): Sheet | null => (isRocky(kind) ? SHEETS[kind] : null);

// ------------------------------------------------------------
// 色
// ------------------------------------------------------------
type Rgb = readonly [r: number, g: number, b: number];
const split = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;
// 時代の色。2つ以上の時代にまたがる単元では、その間の色
export function eraColor({ eras }: { eras: readonly unknown[] }, at: number): string {
  const step = ((ERA_COLORS.length - 1) * at) / (eras.length - 1);
  const low = Math.min(ERA_COLORS.length - 2, Math.floor(step));
  const [a, b] = [split(ERA_COLORS[low]), split(ERA_COLORS[low + 1])];
  return `#${a.map((value, i) => Math.round(value + (b[i] - value) * (step - low)).toString(16).padStart(2, '0')).join('')}`;
}
// 単元を塗る色。時代が分けられていなければ null
export function colorOf(sheet: Sheet, { origin, first, last }: Unit, by: 'rock' | 'era'): string | null {
  return by === 'rock' ? ORIGIN_COLORS[origin] : first === null ? null : eraColor(sheet, (first + last!) / 2);
}

// ------------------------------------------------------------
// 書き方
// ------------------------------------------------------------
// 10億年を単位とする値を、「38.5億」「5,000万」のように書く
export function yearsText(giga: number): string {
  const [value, unit] = giga >= 0.0995 ? [10 * giga, '億'] : giga >= 1e-5 ? [1e5 * giga, '万'] : [1e9 * giga, ''];
  const short = Number(value.toPrecision(3));
  return `${(unit === '億' ? Math.round(10 * short) / 10 : short).toLocaleString('ja-JP')}${unit}`;
}

// 時代の名前。またがるときは、始まりと終わり。前期・中期・後期をすべて含むときは、「ノアキス代」のようにまとめる
export function eraText({ eras }: Sheet, { first, last }: Unit): string {
  if (first === null) return '時代は分けられていない';
  if (first === last) return eras[first].name;
  const whole = (at: number) => {
    const bare = (name: string) => name.replace(/^[前中後]期|\(.*\)$/g, '');
    const among = eras.flatMap(({ name }, i) => (bare(name) === bare(eras[at].name) ? [i] : []));
    return among[0] >= first && among[among.length - 1] <= last! ? bare(eras[at].name) : eras[at].name;
  };
  const [from, to] = [whole(first), whole(last!)];
  return from === to ? from : `${from}〜${to}`;
}

// 何億年前か。決め方が2つあるときは、両方が入る幅。年代が決められていない天体では null
export function ageText({ eras, models }: Sheet, { first, last }: Unit): string | null {
  if (first === null || !models.length) return null;
  const start = eras[first].from;
  const end = eras[last! + 1]?.from ?? [];
  if (!start.length) return end.length ? `約${yearsText(Math.max(...end))}年前より前` : '古い物から、新しい物まで';
  return `約${yearsText(Math.max(...start))}${end.length ? `〜${yearsText(Math.min(...end))}年前` : '年前〜いま'}`;
}
// 時代の始まり。「約39.6億〜39.4億年前から」
export function startText({ eras }: Sheet, at: number): string {
  const { from } = eras[at];
  const next = eras[at + 1]?.from ?? [];
  if (!from.length && next.length) return `約${yearsText(Math.max(...next))}年前より前`;
  if (!from.length) return '';
  const [high, low] = [Math.max(...from), Math.min(...from)];
  return `約${yearsText(high)}${high === low ? '' : `〜${yearsText(low)}`}年前から`;
}

// 仲間ごとの、全表面に占める割合(%)
export const areaOf = (units: readonly Unit[]): number => units.reduce((sum, { area }) => sum + area, 0);
export const shareText = (percent: number): string => `${percent >= 10 ? Math.round(percent) : Number(percent.toPrecision(percent >= 0.1 ? 2 : 1))}%`;
// 地質図のある範囲の割合(%)
export const coverOf = (sheet: Sheet): number => areaOf(sheet.units);

// ------------------------------------------------------------
// 凡例
// ------------------------------------------------------------
// 単元が、凡例の item 番目の仲間か時代に入るか
export const belongs = ({ kin }: Sheet, { origin, first, last }: Unit, by: Keyed['by'], item: number): boolean =>
  by === 'rock' ? kin[item].origin === origin : first !== null && first <= item && item <= last!;

// 仲間か時代の、名前と色と広さ。chosen は、選んだ物の番号
export function keyedOf(sheet: Sheet, by: Keyed['by'], chosen: number | null): Keyed {
  const { units, kin, eras } = sheet;
  const area = (item: number): [only: number, also: number] => {
    const among = units.filter((unit) => belongs(sheet, unit, by, item));
    const only = areaOf(by === 'rock' ? among : among.filter(({ first, last }) => first === last));
    return [only, areaOf(among) - only];
  };
  if (by === 'rock') {
    const note = chosen === null ? '色を押すと、その土地だけを塗ります' : `${kin[chosen].how}全体の${shareText(area(chosen)[0])}です。`;
    return { by, chosen, note, items: kin.map(({ origin, name, how }, i) => ({ name, color: ORIGIN_COLORS[origin], more: how, area: area(i) })) };
  }
  const [only, also] = chosen === null ? [0, 0] : area(chosen);
  const notes = chosen === null
    ? [units.some(({ first, last }) => first !== last) ? '暗いほど古い。2つ以上の時代にまたがる土地は、間の色' : '暗いほど古い', units.some(({ first }) => first === null) ? '色のない所は、時代が分けられていない' : '']
    : [startText(sheet, chosen), only ? `この時代の土地は、全体の${shareText(only)}` : '', also > 0.005 ? `ほかの時代にもまたがる土地は、${shareText(also)}` : ''];
  return { by, chosen, note: notes.filter(Boolean).join('。'), items: eras.map((era, i) => ({ name: era.name, color: eraColor(sheet, i), more: startText(sheet, i), area: area(i) })) };
}

// ------------------------------------------------------------
// 表計算ソフトで開ける一覧
// ------------------------------------------------------------
// 時代の区切り。from は始まり(10億年前)で、決められていなければ null
export interface Period {
  at: BodyKind;
  name: string;
  latin: string;
  from: number | null;
  model: string; // 年代の決め方
}
export function periods(): Period[] {
  const dated = (['mercury', 'moon', 'mars'] as const).map((at) => SHEETS[at].models.flatMap((model, m) => SHEETS[at].eras.map(({ name, latin, from }): Period => ({ at, name, latin, from: from[m] ?? null, model }))));
  const earth = [...EARTH_ERAS, ...EARTH_PERIODS].map(({ name, latin, from }): Period => ({ at: 'earth', name, latin, from, model: 'USGS 2026' }));
  return [...dated[0], ...earth, ...dated[1], ...dated[2]];
}
export const periodsCsv = (): string => toCsv([
  ['天体', '時代', '元の名前', '始まり(100万年前)', '年代の決め方'],
  ...periods().map(({ at, name, latin, from, model }) => [BODIES[at].name, name, latin, from === null ? '' : Number((1000 * from).toPrecision(6)), model]),
]);

export function unitsCsv(sheets: readonly Sheet[]): string {
  return toCsv([
    ['天体', '記号', '単元', '元の図での名前', '成り立ち', '時代の始まり', '時代の終わり', '年代(億年前)の始まり', '年代(億年前)の終わり', '全表面に占める割合(%)', '説明', '地質図'],
    ...sheets.flatMap((sheet) => sheet.units.map((unit) => {
      const { first, last } = unit;
      const old = first === null ? [] : sheet.eras[first].from;
      const young = last === null ? [] : sheet.eras[last + 1]?.from ?? (sheet.models.length ? [0] : []);
      return [
        BODIES[sheet.at].name, unit.code, unit.name, unit.latin, sheet.kin.find(({ origin }) => origin === unit.origin)!.name,
        first === null ? '' : sheet.eras[first].name, last === null ? '' : sheet.eras[last].name,
        old.length ? Number((10 * Math.max(...old)).toFixed(2)) : '', young.length ? Number((10 * Math.min(...young)).toFixed(2)) : '', unit.area, unit.what, `${sheet.by} ${sheet.title} ${sheet.url}`,
      ];
    })),
  ]);
}
