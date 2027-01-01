import { BODIES, MOONS, PLANETS, massOf } from './bodies';
import type { BodyKind } from './bodies';
import { toCsv } from './csv';

// ============================================================
// 惑星と衛星の、内部のつくり(FR-79)。値の選び方と出典は docs/06_planets.md の4.15
//  - 層の境目と密度は、研究の模型の値。質量・慣性モーメント・重力・圧力は、その密度からここで計算する
//  - 確かさは、天体によって大きく違う。測ったものか、模型か、仮定かを、いつも一緒に示す
//  - 長さは平均の半径で表す。つぶれた天体では、どの層も表面と同じ形につぶれているとして描く
// ============================================================

// 物の種類と、その色。似た物は近い色にする: 鉄は黄色と橙色、岩は茶色、水と氷は青、水素は紫。
// 隣り合う層の色は、色の見え方が違う人にも見分けられる差があることを、計算で確かめてある
export const STUFF = {
  solid: { name: '固体の鉄', color: '#f9e08c' },
  liquid: { name: '液体の鉄', color: '#f29b22' },
  melt: { name: 'とけた岩', color: '#ec5647' },
  rock: { name: '岩', color: '#8f5036' },
  upper: { name: '岩(浅い所)', color: '#c18456' },
  crust: { name: '地殻', color: '#bcbdc0' },
  mix: { name: '岩と氷のまざり', color: '#867caa' },
  heavy: { name: '高圧の氷', color: '#80b6ed' },
  water: { name: '液体の水', color: '#1b62cf' },
  ice: { name: '氷', color: '#deeff5' },
  gas: { name: '水素の分子', color: '#dccdf8' },
  rain: { name: 'ヘリウムの雨', color: '#a584e3' },
  metal: { name: '金属水素', color: '#5d52b4' },
  blend: { name: '核への移り変わり', color: '#bc64b1' },
  dilute: { name: '薄まった核', color: '#f0959f' },
  fluid: { name: '水の多い流体', color: '#369b90' },
} as const;
export type Stuff = keyof typeof STUFF;

export interface Shell {
  name: string;
  what: string;   // 何でできているか
  stuff: Stuff;
  top: number;    // 外側の半径(km)
  // 平均の密度(g/cm3)か、底と上の端での密度。rest なら、全体の質量に合うように計算する。省くと、天体の curve を使う
  density?: number | readonly [bottom: number, top: number] | 'rest';
  heat?: string;  // 温度
  soft?: number;  // 外側の境目がぼやけている幅(km)
}

type Basis = 'waves' | 'pull' | 'guess';
export const BASES: Record<Basis, string> = {
  waves: '地震の波などで測ったつくり', pull: '重力などの測定に合わせた模型', guess: '大きさと質量からの仮定',
};

interface Inside {
  basis: Basis;
  shells: readonly Shell[]; // 中心から順に
  curve?: string; // 密度の分布。「中心からの距離:密度」を並べたもの。距離は、平均の半径に対する割合
  inertia?: readonly [value: number, error?: number]; // 測定から求めた、慣性モーメント係数
  text: string;
  sources: readonly (readonly [name: string, url: string])[];
}

// 慣性モーメント係数は、中身が一様な球なら0.4で、重い物が中心に集まっているほど小さい。
// 木星と土星の値は、自転の軸のまわりの値(赤道半径で割った0.26393と0.2181)から、ほかと同じ、平均の値に直した
const ICY: readonly [string, string] = ['氷の衛星の内部の模型(2018年)', 'https://arxiv.org/abs/1705.03999'];
const WORLDS: readonly [string, string] = ['氷の天体のまとめ(2025年)', 'https://arxiv.org/abs/2511.18776'];
const GIANTS: readonly [string, string] = ['巨大惑星の密度の分布(2024年)', 'https://arxiv.org/abs/2407.05853'];
const INERTIA: readonly [string, string] = ['慣性モーメント(2023年)', 'https://arxiv.org/abs/2308.04986'];
const URANIAN: readonly (readonly [string, string])[] = [
  ['天王星の衛星の内部(2023年)', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC10078161/'],
  ['NASA/JPL', 'https://www.jpl.nasa.gov/news/new-study-of-uranus-large-moons-shows-4-may-hold-water/'],
];
const r = (kind: BodyKind, part = 1) => part * BODIES[kind].mean;

// 岩の中心と氷の層に分かれていると仮定した、天王星の衛星。sea は、あるかもしれない海の厚さの上限(km)
function uranian(kind: BodyKind, core: number, sea: number): Inside {
  return {
    basis: 'guess',
    shells: [
      { name: '岩の中心', what: '岩(密度を仮定)', stuff: 'rock', top: core, density: 3.06 },
      ...(sea ? [{ name: '海?', what: 'あるかもしれない塩水', stuff: 'water', top: core + sea, density: 1.05 } as const] : []),
      { name: '氷の層', what: '氷', stuff: 'ice', top: r(kind), density: 'rest' },
    ],
    text: `大きさと質量から分かるのは、岩と氷の割合だけです。岩の密度を3.06 g/cm³として、中心に集まっていると仮定しました。${sea
      ? `氷の底に、薄い海(厚くても${sea} km)が残っているかもしれないので(2023年の計算)、いちばん厚い場合を描いています。`
      : 'いまも液体の水が残っている見込みは低いとされています(2023年の計算)。'}`,
    sources: URANIAN,
  };
}

export const INSIDES: Record<BodyKind, Inside> = {
  mercury: {
    basis: 'pull', inertia: [0.346, 0.009],
    shells: [
      { name: '内核', what: '固体の鉄(大きさは不明)', stuff: 'solid', top: 369.4, density: 8.216 },
      { name: '外核', what: '液体の鉄(ケイ素など入り)', stuff: 'liquid', top: 2015.5, density: 7.11, heat: '外側の端で約1,700℃' },
      { name: 'マントル', what: '岩', stuff: 'rock', top: 2401.2, density: 3.279 },
      { name: '地殻', what: '岩', stuff: 'crust', top: r('mercury'), density: 2.979 },
    ],
    text: '半径の8割あまり、質量の7割あまりを、鉄の核が占めます。自転のわずかなゆれから、核の外側がとけていることが分かりました。内核の大きさは決まっておらず(半径0〜1,800 km)、ここでは一例を描いています。',
    sources: [['水星の内部(2018年)', 'https://arxiv.org/abs/1806.02024']],
  },
  venus: {
    basis: 'pull', inertia: [0.337, 0.024],
    shells: [
      { name: '核', what: '鉄(液体か固体かは不明)', stuff: 'liquid', top: 3508, density: 10.358 },
      { name: 'マントルと地殻', what: '岩', stuff: 'rock', top: r('venus'), density: 'rest' },
    ],
    text: '地震計による観測がなく、内部はほとんど分かっていません。自転の軸がゆっくり首を振る動きを、2006〜2020年に地球からレーダーで測って、核の半径が約3,500 km(誤差500 km)と見積もられました。核が液体か固体か、地殻の厚さがどれだけかは、まだ分かりません。',
    sources: [['金星の自転と核(2021年)', 'https://arxiv.org/abs/2103.01504']],
  },
  earth: {
    basis: 'waves', inertia: [0.33069, 0.00001],
    shells: [
      { name: '内核', what: '固体の鉄とニッケル', stuff: 'solid', top: r('earth', 0.19173), heat: '外側の端で約4,900〜5,900℃' },
      { name: '外核', what: '液体の鉄とニッケル', stuff: 'liquid', top: r('earth', 0.54622), heat: '約3,600〜5,900℃' },
      { name: '下部マントル', what: '岩', stuff: 'rock', top: r('earth', 0.89484), heat: '底で約3,600〜4,300℃' },
      { name: '上部マントル', what: '岩', stuff: 'upper', top: r('earth', 0.99617) },
      { name: '地殻', what: '岩(厚さは世界の平均)', stuff: 'crust', top: r('earth') },
    ],
    // 標準の模型 PREM(海の水を、地殻に置きかえたもの)
    curve: '0:13.0885 .0471:13.0689 .0942:13.0101 .1413:12.9121 .19173:12.7636 .19173:12.1663 .2355:12.0099 .2982:11.734 .361:11.3904 .4238:10.9709 .4866:10.4673 .54622:9.9035 '
      + '.54622:5.5665 .5698:5.4914 .6279:5.3072 .7063:5.0547 .7848:4.7898 .8633:4.5037 .89484:4.3807 .89484:3.9921 .9058:3.9758 .9372:3.7238 .9372:3.5433 .9655:3.4358 .9655:3.3595 .99617:3.3808 '
      + '.99617:2.9 .99765:2.9 .99765:2.6 1:2.6',
    text: '地震の波の伝わり方から、層の深さと密度が、くわしく分かっています(1981年の標準の模型)。横波が伝わらないので、外核は液体です。温度は直接には測れず、鉄のとける温度の実験などから見積もった値で、大きな幅があります。',
    sources: [
      ['標準の模型 PREM(1981年)', 'https://doi.org/10.1016/0031-9201(81)90046-7'],
      ['核の温度のまとめ(2016年)', 'https://raf.scholars.harvard.edu/publications/melting-fe-alloys-and-thermal-structure-core'],
    ],
  },
  moon: {
    basis: 'waves', inertia: [0.393, 0.0001],
    shells: [
      { name: '内核', what: '固体の鉄', stuff: 'solid', top: 258, density: 7.822 },
      { name: '外核', what: '液体の鉄', stuff: 'liquid', top: 362, density: 5.3 },
      { name: 'マントル', what: '岩', stuff: 'rock', top: 1698.9, density: 'rest' },
      { name: '地殻', what: 'ひびやすきまの多い岩', stuff: 'crust', top: r('moon'), density: 2.55 },
    ],
    text: '潮の力で月が変形する度合いなどを、いろいろな模型と比べた研究(2023年)から、固体の内核があると考えられています。核は、半径の約2割しかありません。外核の密度は、測った慣性モーメントに合うように、ここで決めました。',
    sources: [
      ['月の内核(2023年)', 'https://pubmed.ncbi.nlm.nih.gov/37138080/'],
      ['月の地殻と核の境目(2019年)', 'https://arxiv.org/abs/1903.07205'],
    ],
  },
  mars: {
    basis: 'waves', inertia: [0.3634],
    shells: [
      { name: '内核', what: '固体の鉄(確かめている途中)', stuff: 'solid', top: 613, density: 6.65, heat: '約2,100℃' },
      { name: '外核', what: '液体の鉄(硫黄など入り)', stuff: 'liquid', top: 1675, density: 6.65, heat: '約1,800〜2,100℃' },
      { name: 'とけた岩の層', what: '液体の岩', stuff: 'melt', top: 1825, density: 4.05 },
      { name: 'マントル', what: '岩', stuff: 'rock', top: 3339.5, density: [4.007, 3.282] },
      { name: '地殻', what: '岩', stuff: 'crust', top: r('mars'), density: 2.9 },
    ],
    text: '探査機インサイトの地震計が、内部を調べました。核のすぐ外にとけた岩の層があること(2023年)と、固体の内核があること(2025年)が報告されています。内核は、23回の弱い地震から見つけたもので、まだ広く認められてはいません。マントルの密度は、質量と慣性モーメントに合うように、ここで決めました。',
    sources: [
      ['とけた岩の層(2023年)', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC10600012/'],
      ['固体の内核(2025年)', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12408336/'],
      ['Eos の記事', 'https://eos.org/articles/scientists-may-have-finally-detected-a-solid-inner-core-on-mars'],
    ],
  },
  jupiter: {
    basis: 'pull', inertia: [0.2658, 0.0001],
    shells: [
      { name: '中心の核?', what: '岩と氷(あるかどうかは不明)', stuff: 'rock', top: r('jupiter', 0.037) },
      { name: '薄まった核', what: '岩や氷が、水素とヘリウムにとけたもの', stuff: 'dilute', top: r('jupiter', 0.42), heat: '約1万3,700℃以上', soft: 2000 },
      { name: '核への移り変わり', what: '岩や氷が、外ほど少なくなる', stuff: 'blend', top: r('jupiter', 0.62), heat: '約9,700〜1万3,700℃', soft: 4000 },
      { name: '金属水素', what: '電気を通す、液体の水素とヘリウム', stuff: 'metal', top: r('jupiter', 0.7), heat: '約8,100〜9,700℃', soft: 1500 },
      { name: 'ヘリウムの雨', what: '水素から分かれたヘリウムが沈む', stuff: 'rain', top: r('jupiter', 0.87), heat: '約4,700〜8,100℃', soft: 1500 },
      { name: '分子の水素', what: '水素とヘリウム(気体から液体へ)', stuff: 'gas', top: r('jupiter'), heat: '底で約4,700℃' },
    ],
    curve: '0:19.07 .006:19.04 .012:18.98 .018:18.88 .024:18.73 .031:18.54 .037:18.31 .037:4.52 .102:4.4 .137:4.33 .172:4.25 .205:4.16 .24:4.04 .275:3.91 .312:3.76 .35:3.6 .387:3.42 .416:3.27 .436:3.15 .454:3.04 .469:2.92 '
      + '.498:2.68 .517:2.52 .531:2.41 .547:2.31 .567:2.2 .661:1.75 .744:1.35 .827:.96 .829:.92 .867:.74 .884:.65 .904:.52 .928:.37 .963:.18 .98:.07 .988:.03 .994:.01 1:0',
    text: '探査機ジュノーが測った重力から、中心の岩や氷は、1つの球にまとまらず、水素とヘリウムにとけて、大きく広がっていると考えられています。境目の深さと温度は2024年の模型、密度は別の模型の値です。中心に小さな核が残っているかは、分かっていません。',
    sources: [['木星の5つの層(2024年)', 'https://arxiv.org/abs/2401.12166'], GIANTS, INERTIA],
  },
  saturn: {
    basis: 'pull', inertia: [0.222, 0.0003],
    shells: [
      { name: '薄まった核', what: '岩や氷が、水素とヘリウムにとけたもの', stuff: 'dilute', top: r('saturn', 0.59), soft: 5000 },
      { name: '金属水素', what: '電気を通す、液体の水素とヘリウム', stuff: 'metal', top: r('saturn', 0.67), soft: 1500 },
      { name: '分子の水素', what: '水素とヘリウム(気体から液体へ)', stuff: 'gas', top: r('saturn') },
    ],
    curve: '0:6.04 .014:6.03 .027:6.01 .04:5.98 .053:5.93 .066:5.86 .08:5.78 .094:5.68 .108:5.56 .123:5.43 .139:5.27 .156:5.08 .174:4.86 .197:4.58 .225:4.2 .293:3.29 .317:2.99 .339:2.73 .36:2.5 .38:2.29 .4:2.1 .42:1.93 .44:1.77 .46:1.62 '
      + '.482:1.48 .504:1.34 .528:1.22 .552:1.1 .578:1 .606:.89 .637:.8 .67:.71 .71:.61 .789:.44 .933:.14 .991:0 1:0',
    text: '輪に立つ波から、土星そのものの振動が分かります。これと重力から、中心の岩や氷が、半径の約6割まで、少しずつ薄まりながら広がっていることが分かりました(2021年)。水素が金属のようになる深さは、圧力が約100 GPa(100万気圧)になる所としました。',
    sources: [['土星の広がった核(2021年)', 'https://arxiv.org/abs/2104.13385'], GIANTS, INERTIA],
  },
  uranus: {
    basis: 'pull',
    shells: [
      { name: '岩の核', what: '岩', stuff: 'rock', top: r('uranus', 0.175), heat: '外側の端で約5,800℃' },
      { name: '水の多い層', what: '水などの、熱く濃い流体', stuff: 'fluid', top: r('uranus', 0.772), heat: '約2,100〜5,800℃' },
      { name: '水素とヘリウム', what: '気体から、しだいに液体へ', stuff: 'gas', top: r('uranus'), heat: '底で約2,100℃' },
    ],
    curve: '0:10.32 .016:10.31 .031:10.28 .054:10.21 .078:10.08 .103:9.9 .13:9.64 .158:9.31 .175:9.08 .175:4.07 .323:3.61 .373:3.45 .414:3.3 .458:3.13 .513:2.9 .548:2.74 .579:2.58 .627:2.32 .653:2.16 .679:1.99 .7:1.83 .719:1.68 .74:1.5 .758:1.33 .772:1.19 '
      + '.772:.4 .814:.34 .904:.2 .936:.14 .956:.1 .98:.04 .992:.01 1:0',
    text: '近くまで行った探査機は、1986年のボイジャー2号だけです。測った重力に合う中身は1つに決まらず、水が多いとも、岩が多いとも考えられます(2025年の研究)。ここでは、水の多い、3つの層の模型を描いています。',
    sources: [['天王星と海王星の3つの層(2013年)', 'https://arxiv.org/abs/1207.2309'], ['水が多いか、岩が多いか(2025年)', 'https://arxiv.org/abs/2510.00175'], GIANTS],
  },
  neptune: {
    basis: 'pull',
    shells: [
      { name: '岩の核', what: '岩', stuff: 'rock', top: r('neptune', 0.147), heat: '外側の端で約4,900℃' },
      { name: '水の多い層', what: '水などの、熱く濃い流体', stuff: 'fluid', top: r('neptune', 0.605), heat: '底で約4,900℃' },
      { name: '水素とヘリウム', what: '水なども多くまざる。深い所は液体', stuff: 'gas', top: r('neptune') },
    ],
    curve: '0:11.22 .016:11.21 .032:11.18 .053:11.11 .071:11.02 .088:10.91 .101:10.82 .115:10.7 .132:10.54 .147:10.38 .147:5.53 .206:5.32 .249:5.17 .312:4.92 .355:4.73 .385:4.59 .42:4.41 .451:4.23 .513:3.85 .536:3.69 .56:3.52 .584:3.34 .605:3.16 '
      + '.605:1.76 .615:1.72 .689:1.48 .747:1.27 .848:.87 .904:.65 .933:.52 .951:.44 .963:.37 .974:.29 .981:.24 .987:.18 .997:.03 1:0',
    text: '近くまで行った探査機は、1989年のボイジャー2号だけです。測った重力に合う中身は1つに決まらず、水が多いとも、岩が多いとも考えられます(2025年の研究)。ここでは、水の多い、3つの層の模型を描いています。外側の層にも、水などの重い物が多くまざります。',
    sources: [['天王星と海王星の3つの層(2013年)', 'https://arxiv.org/abs/1207.2309'], ['水が多いか、岩が多いか(2025年)', 'https://arxiv.org/abs/2510.00175'], GIANTS],
  },
  phobos: {
    basis: 'guess',
    shells: [{ name: '岩', what: 'すきまの多い岩(氷があるかは不明)', stuff: 'rock', top: r('phobos'), density: 'rest' }],
    text: '密度が、つまった岩よりずっと小さいので、中にすきまが多いと考えられています。氷がふくまれるか、層に分かれているかは、分かっていません。ここでは、どこも同じとして描いています。',
    sources: [['マーズ・エクスプレスの成果(2025年)', 'https://link.springer.com/10.1007/s11214-025-01165-7'], ['NASA の研究報告', 'https://ntrs.nasa.gov/citations/20130010070']],
  },
  deimos: {
    basis: 'guess',
    shells: [{ name: '岩', what: 'すきまの多い岩', stuff: 'rock', top: r('deimos'), density: 'rest' }],
    text: '密度が、つまった岩の半分ほどしかなく、体積の23〜44%がすきまとも見積もられています。層に分かれているかは、分かっていません。ここでは、どこも同じとして描いています。',
    sources: [['NASA の研究報告', 'https://ntrs.nasa.gov/citations/20130010070']],
  },
  io: {
    basis: 'pull', inertia: [0.37685, 0.00035],
    shells: [
      { name: '核', what: '液体の鉄と硫黄', stuff: 'liquid', top: 950, density: 5.15 },
      { name: 'マントル', what: '岩(ところどころでとけている)', stuff: 'rock', top: r('io') - 50, density: 'rest' },
      { name: '岩の殻', what: '冷えて固い岩', stuff: 'crust', top: r('io'), density: 3.259 },
    ],
    text: '木星に引かれて形が変わる度合いを、探査機ジュノーが測りました。変わり方が小さいので、浅い所の全体に広がるマグマの海は、ないと考えられています(2025年)。核の大きさと殻の厚さは、見積もりの値です。',
    sources: [['マグマの海はない(2025年)', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11798835/'], ['イオの内部の模型(2026年)', 'https://arxiv.org/abs/2603.19095']],
  },
  europa: {
    basis: 'pull', inertia: [0.346, 0.005],
    shells: [
      { name: '核', what: '鉄', stuff: 'liquid', top: 521, density: 8 },
      { name: 'マントル', what: '岩', stuff: 'rock', top: 1447, density: 'rest' },
      { name: '海', what: '塩水', stuff: 'water', top: r('europa') - 29, density: 1.06, heat: '約−3℃' },
      { name: '氷の殻', what: '氷', stuff: 'ice', top: r('europa'), density: 0.93, heat: '約−170〜−3℃' },
    ],
    text: '探査機ジュノーが2022年に、氷から出るマイクロ波を測り、氷の殻の厚さを約29 km(誤差10 km)と見積もりました。その下の海、岩、鉄の核の大きさは、重力の測定に合わせた模型の値です。',
    sources: [['氷の殻の厚さ', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12827049/'], ICY],
  },
  ganymede: {
    basis: 'pull', inertia: [0.3115, 0.0028],
    shells: [
      { name: '核', what: '鉄', stuff: 'liquid', top: 490, density: 8 },
      { name: 'マントル', what: '岩', stuff: 'rock', top: 1803, density: 'rest' },
      { name: '高圧の氷', what: '圧力で重くなった氷', stuff: 'heavy', top: 2189, density: 1.36 },
      { name: '海', what: '液体の水', stuff: 'water', top: r('ganymede') - 70, density: 1.14, heat: '上の端で約−8℃' },
      { name: '氷の殻', what: '氷', stuff: 'ice', top: r('ganymede'), density: 0.93 },
    ],
    text: '重力の測定に合わせた模型の1つです。氷の下の海は、圧力で重くなった氷の上にあると考えられています。氷の殻の厚さは決まっておらず、海の温度をどう仮定するかで、5〜130 kmまで変わります。',
    sources: [ICY, WORLDS],
  },
  callisto: {
    basis: 'pull', inertia: [0.3549, 0.0042],
    shells: [
      { name: '岩と鉄の中心', what: '岩と鉄', stuff: 'rock', top: 670, density: 3.15 },
      { name: '岩と氷のまざり', what: '分かれきらずに残った岩と氷', stuff: 'mix', top: 2120, density: 'rest' },
      { name: '海', what: '液体の水', stuff: 'water', top: 2270, density: 1.09 },
      { name: '氷の殻', what: '氷', stuff: 'ice', top: r('callisto'), density: 0.93 },
    ],
    text: '岩と氷が、完全には分かれていない衛星と考えられています。氷の殻と海の厚さは、2005年の研究の範囲の中ほどの値、その下の密度は、質量と慣性モーメントに合うように、ここで計算した値です。慣性モーメントは、実際より大きく出ているかもしれません。',
    sources: [['カリストの内部(2005年)', 'https://ui.adsabs.harvard.edu/abs/2005Icar..177..550K/abstract'], ICY],
  },
  mimas: {
    basis: 'pull',
    shells: [
      { name: '岩の中心', what: '岩(密度を仮定)', stuff: 'rock', top: 97, density: 'rest' },
      { name: '海', what: '液体の水', stuff: 'water', top: r('mimas') - 25, density: 1 },
      { name: '氷の殻', what: '氷', stuff: 'ice', top: r('mimas'), density: 0.92 },
    ],
    text: '軌道のずれの解析(2024年)から、厚さ20〜30 kmの氷の下に、できてから2,500万年より若い海があると考えられています。岩の中心の大きさは、海が体積の半分あまりになるように決めました。',
    sources: [WORLDS, ['Eos の記事(2024年)', 'https://eos.org/articles/thats-no-moon-its-an-ocean-world']],
  },
  enceladus: {
    basis: 'pull', inertia: [0.3305],
    shells: [
      { name: '岩の中心', what: '水のしみた、軽い岩', stuff: 'rock', top: 191, density: 'rest' },
      { name: '海', what: '塩水', stuff: 'water', top: 229, density: 1.02 },
      { name: '氷の殻', what: '氷', stuff: 'ice', top: r('enceladus'), density: 0.925 },
    ],
    text: '重力と形から計算した模型です(2016年)。氷の殻の厚さは、平均で約23 km、南極では約7 kmしかなく、そこの割れ目から、水蒸気と氷の粒が吹き出しています。岩の中心は、水のしみた、軽い岩と考えられています。',
    sources: [['エンケラドスとディオネの海(2016年)', 'https://arxiv.org/abs/1610.00548'], WORLDS],
  },
  tethys: {
    basis: 'guess',
    shells: [
      { name: '岩の中心', what: '岩(密度を仮定)', stuff: 'rock', top: 158, density: 3 },
      { name: '氷の層', what: '氷', stuff: 'ice', top: r('tethys'), density: 'rest' },
    ],
    text: '密度が氷に近く、岩は質量の1割ほどしかないと考えられています。岩が中心に集まっているかどうかは、分かっていません。ここでは、集まっていると仮定しました。',
    sources: [['土星の中くらいの衛星のまとめ(2024年)', 'https://cris.unibo.it/retrieve/b141b272-9dba-4973-b60c-ede6d3c85a31/Rhoden2024.pdf']],
  },
  dione: {
    basis: 'pull',
    shells: [
      { name: '岩の中心', what: '水のしみた、軽い岩', stuff: 'rock', top: 397, density: 'rest' },
      { name: '海', what: '塩水', stuff: 'water', top: 462, density: 1.02 },
      { name: '氷の殻', what: '氷', stuff: 'ice', top: r('dione'), density: 0.925 },
    ],
    text: '重力と形から計算した模型です(2016年)。厚さ約100 km(誤差23 km)の氷の下に、深さ約65 km(誤差30 km)の海があることになります。',
    sources: [['エンケラドスとディオネの海(2016年)', 'https://arxiv.org/abs/1610.00548']],
  },
  rhea: {
    basis: 'pull', inertia: [0.3721, 0.0036],
    shells: [
      { name: '岩と氷のまざり', what: '分かれきらずに残った岩と氷', stuff: 'mix', top: 647, density: 'rest' },
      { name: '氷の層', what: '氷', stuff: 'ice', top: r('rhea'), density: 0.93 },
    ],
    text: '重力の測定の解釈が分かれていて、岩と氷が分かれているかどうかも決まっていません(2016年の研究)。ここでは、つり合いのとれた形だと仮定して求めた慣性モーメントに合うように、岩と氷のまざった中心と、氷の層に分けました。',
    sources: [['レアの重力と内部(2016年)', 'https://ui.adsabs.harvard.edu/abs/2016Icar..264..264T']],
  },
  titan: {
    basis: 'pull', inertia: [0.3438, 0.0005],
    shells: [
      { name: '岩の中心', what: '水をふくんだ、軽い岩', stuff: 'rock', top: 2104, density: 'rest' },
      { name: '高圧の氷', what: '圧力で重くなった氷', stuff: 'heavy', top: 2131, density: 1.33 },
      { name: '海', what: '液体の水', stuff: 'water', top: r('titan') - 74, density: 1.13, heat: '上の端で約−8℃' },
      { name: '氷の殻', what: '氷', stuff: 'ice', top: r('titan'), density: 0.93, heat: '約−179〜−8℃' },
    ],
    text: '重力の測定に合わせた模型の1つです。氷の殻の厚さは決まっておらず、50 kmから150 kmほどまでの値が考えられています。2025年には、全体に広がる海はなく、とけかけた氷の所々に水がたまっている、という研究も出ました。',
    sources: [ICY, WORLDS, ['NASA/JPL(2025年)', 'https://www.jpl.nasa.gov/news/nasa-study-suggests-saturns-moon-titan-may-not-have-global-ocean/']],
  },
  iapetus: {
    basis: 'guess',
    shells: [
      { name: '岩の中心', what: '岩と鉄(密度を仮定)', stuff: 'rock', top: 294, density: 3.4 },
      { name: '氷の層', what: '氷', stuff: 'ice', top: r('iapetus'), density: 'rest' },
    ],
    text: '岩は質量の約2割で、残りは氷と考えられています。岩が中心に集まっているかどうかは、分かっていません。ここでは、集まっていると仮定しました。',
    sources: [['イアペトゥスの氷の割合(2026年)', 'https://arxiv.org/abs/2610.34081']],
  },
  miranda: uranian('miranda', 115, 0),
  ariel: uranian('ariel', 379, 30),
  umbriel: uranian('umbriel', 379, 30),
  titania: uranian('titania', 547, 50),
  oberon: uranian('oberon', 531, 50),
  triton: {
    basis: 'guess',
    shells: [
      { name: '岩の中心', what: '岩', stuff: 'rock', top: 1114, density: 'rest' },
      { name: '海?', what: 'あるかもしれない塩水', stuff: 'water', top: 1238.9, density: 1.06 },
      { name: '氷の殻', what: '氷', stuff: 'ice', top: r('triton'), density: 0.93 },
    ],
    text: '分かっているのは、1989年にボイジャー2号が測った、大きさと質量です。氷の下に海があるかどうかは、確かめられていません。ここでは、2026年の研究が計算の前提にした模型を描いています。',
    sources: [['トリトンの内部を調べる方法(2026年)', 'https://arxiv.org/abs/2608.29784']],
  },
};

const G = 6.6743e-11; // m3/kg/s2
const STEPS = 160;    // 1つの層を分けて計算する数
const cube = (x: number) => x * x * x;
const BALL = (4 / 3) * Math.PI * 1e-12; // 半径(km)の3乗と密度(g/cm3)から、質量(10の24乗kg)を求める係数

// 中心からある距離の所の様子
export interface Depth {
  r: number;        // 中心からの距離(km)
  depth: number;    // 表面からの深さ(km)
  shell: number;    // 層の番号
  density: number;  // g/cm3
  gravity: number;  // m/s2
  pressure: number; // GPa
  mass: number;     // それより内側の質量の、全体に対する割合
}

// 天体の内部。密度から、重力と圧力を計算する
export class Interior {
  readonly radius: number; // 平均の半径(km)
  readonly shells: readonly Shell[];
  readonly ratio: number;   // 模型の質量の、測った質量に対する倍率
  readonly inertia: number; // 模型の慣性モーメント係数
  private readonly ends: (readonly [bottom: number, top: number])[] = []; // 層ごとの、底と上の端での密度
  private readonly curve: readonly (readonly [r: number, density: number])[];
  private readonly at: number[] = [0];   // 計算した所の、中心からの距離(km)
  private readonly within: number[] = [0]; // その内側の質量(10の24乗kg)
  private readonly press: number[] = [];

  constructor(readonly kind: BodyKind) {
    const { shells, curve = '' } = INSIDES[kind];
    this.shells = shells;
    this.radius = BODIES[kind].mean;
    this.curve = curve ? curve.split(' ').map((pair) => pair.split(':').map(Number)).map(([part, density]) => [part * this.radius, density] as const) : [];
    const volume = (i: number) => BALL * (cube(shells[i].top) - cube(this.floor(i)));
    const known = shells.reduce((sum, { density }, i) => sum + (typeof density === 'number' ? density * volume(i) : 0), 0);
    for (const [i, { density }] of shells.entries()) {
      if (typeof density === 'object') this.ends.push(density);
      else {
        const even = density === 'rest' ? (massOf(kind) - known) / volume(i) : density ?? 0;
        this.ends.push([even, even]);
      }
    }
    let turning = 0;
    for (const [i, { top }] of shells.entries()) {
      const bottom = this.floor(i);
      const step = (top - bottom) / STEPS;
      for (let n = 0; n < STEPS; n++) {
        const [a, b] = [bottom + n * step, bottom + (n + 1) * step];
        const middle = (a + b) / 2;
        const mass = BALL * (cube(b) - cube(a)) * this.densityAt(middle, i);
        turning += (2 / 3) * mass * middle * middle;
        this.at.push(b);
        this.within.push(this.within[this.within.length - 1] + mass);
      }
    }
    const last = this.at.length - 1;
    this.press[last] = 0;
    for (let n = last; n > 0; n--) {
      const [a, b] = [this.at[n - 1], this.at[n]];
      const middle = (a + b) / 2;
      const pull = (G * 1e24 * (this.within[n] + this.within[n - 1])) / 2 / (1000 * middle) ** 2;
      this.press[n - 1] = this.press[n] + 1e-9 * 1000 * this.densityAt(middle, Math.floor((n - 1) / STEPS)) * pull * 1000 * (b - a);
    }
    const whole = this.within[last];
    this.ratio = whole / massOf(kind);
    this.inertia = turning / whole / this.radius ** 2;
  }

  // 層の底の、中心からの距離
  floor(i: number): number {
    return i ? this.shells[i - 1].top : 0;
  }

  private densityAt(r: number, shell: number): number {
    const { curve, shells } = this;
    if (!curve.length) {
      const [bottom, top] = this.ends[shell];
      return bottom + ((top - bottom) * (r - this.floor(shell))) / (shells[shell].top - this.floor(shell));
    }
    const n = Math.max(1, curve.findIndex(([at], i) => i > 0 && at >= r && at > curve[i - 1][0]));
    const [[a, low], [b, high]] = [curve[n - 1], curve[n]];
    return low + ((high - low) * (r - a)) / (b - a);
  }

  // 層の平均の密度(g/cm3)
  meanDensity(i: number): number {
    return (this.within[(i + 1) * STEPS] - this.within[i * STEPS]) / (BALL * (cube(this.shells[i].top) - cube(this.floor(i))));
  }

  // 層の質量の、全体に対する割合
  share(i: number): number {
    return (this.within[(i + 1) * STEPS] - this.within[i * STEPS]) / this.within[this.within.length - 1];
  }

  look(distance: number): Depth {
    const { at, within, press, radius, shells } = this;
    const r = Math.min(radius, Math.max(0, distance));
    const shell = Math.max(0, shells.findIndex(({ top }) => r <= top + 1e-6));
    const bottom = this.floor(shell);
    const along = ((r - bottom) / (shells[shell].top - bottom)) * STEPS;
    const n = shell * STEPS + Math.min(STEPS - 1, Math.floor(along));
    const part = Math.min(1, Math.max(0, (r - at[n]) / (at[n + 1] - at[n])));
    const inner = within[n] + part * (within[n + 1] - within[n]);
    return {
      r, depth: radius - r, shell,
      density: this.densityAt(r, shell),
      gravity: r < 1e-3 * radius ? 0 : (G * 1e24 * inner) / (1000 * r) ** 2,
      pressure: press[n] + part * (press[n + 1] - press[n]),
      mass: inner / within[within.length - 1],
    };
  }
}

const made = new Map<BodyKind, Interior>();
export function interiorOf(kind: BodyKind): Interior {
  let found = made.get(kind);
  if (!found) made.set(kind, (found = new Interior(kind)));
  return found;
}

// 並べる順。惑星のすぐ後ろに、その衛星を置く
export const WITHIN: readonly BodyKind[] = [...PLANETS.slice(0, 3), 'moon', ...PLANETS.slice(3), ...MOONS.filter((kind) => kind !== 'moon')];

const four = (value: number) => Number(value.toPrecision(4));
const held = ({ density }: Shell): string => (density === 'rest' ? '全体の質量から計算' : '模型の値');

// 全部の天体の、層の表
export function shellsCsv(): string {
  return toCsv([
    ['天体', '層', '主な物', '底の深さ(km)', '上の端の深さ(km)', '外側の半径(平均の半径に対する割合)', '平均の密度(g/cm3)', '密度の決め方', '底の圧力(GPa)', '底の重力(m/s2)', '温度', '質量の割合', 'もとにしたもの', '出典'],
    ...WITHIN.flatMap((kind) => {
      const inside = interiorOf(kind);
      const { basis, sources } = INSIDES[kind];
      return inside.shells.map((shell, i) => {
        const bottom = inside.look(inside.floor(i) + 1e-5);
        return [
          BODIES[kind].name, shell.name, shell.what, four(inside.radius - inside.floor(i)), four(inside.radius - shell.top), four(shell.top / inside.radius),
          four(inside.meanDensity(i)), held(shell), four(bottom.pressure), four(bottom.gravity), shell.heat ?? '', four(inside.share(i)), BASES[basis], sources.map(([, url]) => url).join(' '),
        ];
      });
    }),
  ]);
}

// 1つの天体の、深さごとの値
export function depthsCsv(kind: BodyKind): string {
  const inside = interiorOf(kind);
  const rows = inside.shells.flatMap((shell, i) => {
    const [bottom, count] = [inside.floor(i), Math.max(4, Math.round((60 * (shell.top - inside.floor(i))) / inside.radius))];
    return Array.from({ length: count + 1 }, (_, n) => {
      const r = bottom + ((shell.top - bottom) * n) / count;
      const at = inside.look(n === 0 ? r + 1e-5 : n === count ? r - 1e-5 : r);
      return [four(inside.radius - r), four(r), shell.name, four(at.density), four(at.pressure), four(at.gravity), four(at.mass)];
    });
  });
  return toCsv([['深さ(km)', '中心からの距離(km)', '層', '密度(g/cm3)', '圧力(GPa)', '重力(m/s2)', '内側の質量の割合'], ...rows.reverse()]);
}
