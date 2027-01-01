import type { Spot } from '../world/charted';
import { BODIES } from './bodies';
import type { BodyKind } from './bodies';
import { toCsv } from './csv';
import { figureOf } from './geodesy';
import { dipoleOf, groundAt, Harmonics, place } from './harmonics';
import type { Coefficients, Dipole, FieldMap, Peak } from './harmonics';

// ============================================================
// 惑星と衛星の磁場(FR-80)。値の選び方と出典は docs/06_planets.md の4.16
//  - 天体の中から出ている磁場を、探査機や観測所の測定に合わせた係数から計算する。太陽風や、まわりを流れる電流が作る磁場は入っていない
//  - 地図の色・磁力線・照準の先の値・表は、どれも同じ係数から求める。強さと向きは、標高の基準にしている楕円体の面での値
//  - 単位は nT(ナノテスラ)。1 µT = 1,000 nT、1ガウス = 100 µT
// ============================================================

interface Magnet {
  base: number;    // 係数の基準にする半径(km)
  top: number;     // 係数の次数の上限。大きいほど、細かい所まで分かっている
  table?: string;  // 係数(nT)。g10 g11 h11 g20 g21 h21 g22 h22 … の順。省いた天体は、ファイルから読む
  axial?: boolean; // 経度によらない成分だけで、g10 g20 g30 … の順か
  crust?: boolean; // いま作られているのではなく、岩に残っている磁場か
  range: number;   // 地図の色の範囲(nT)
  pause?: readonly [near: number, far?: number]; // 磁気圏の太陽の側の端までの、中心からの距離(半径)。2つあれば、その間
  twin?: boolean;  // pause の2つは、間ではなく、その2つのどちらかにあることが多いという意味か
}

export const MAGNETS = {
  mercury: { base: 2440, top: 4, axial: true, table: '-190 -74.6 -22 -5.7', range: 700, pause: [1.45] },
  earth: { base: 6371.2, top: 13, range: 70000, pause: [10, 11] },
  mars: { base: 3393.5, top: 134, crust: true, range: 1500 },
  jupiter: {
    base: 71492, top: 13, range: 2e6, pause: [63, 92], twin: true,
    table: `410993.4 -71305.9 20958.4 11796.7 -56972.4 -42549 48250.2 20221.5 2799.3 -37488.4 -32890.6 15396.8 42518.4 -1489.8 -27397.7 -34402 -8080.8 32452.4
      -2440.5 27438.6 -10848.3 -501.4 -17919.1 -1325.1 -18265.7 4221.8 45363.1 16599.5 -826.2 -17345.8 6000.6 -2544.5 10568.8 -4987.7 10091.5 -20968 9887.6
      14016.9 12192.4 -10119.1 -12548.7 -294.9 2742.2 13948.3 1557.6 -3686.9 8018.2 4783.1 59.9 5366.1 -7654.8 -7099.5 -11398.6 -1533.4 2171 -7055.7 5301.6
      3060.6 -6618.1 -2488.3 -1933.8 3700.8 -5802.9 10849.5 1323.8 -2297.4 -6952.2 -12833.5 -95 10019.6 -4746.6 -1725.6 -1301.7 2387.1 -4284.6 -3237.1
      -1436.7 906.1 -3024.6 -3178.3 8914.4 -3506.7 -7899.6 288.1 -1328.3 773.6 6566.5 3592.7 -1275.3 -3170.8 3617.1 1406.3 -194.8 -1526.6 1960.3 1313.3
      956.9 -2314.6 1831.7 -2516.5 1883.2 -5689.8 2836.1 5570.3 4259.4 -2541.6 3776.7 -1795.2 764.4 -217.8 2112.3 -628.3 724.8 -1619.6 2496.3 454.6 840.1
      -840 1179.4 1581.4 1311.6 3056.9 549.1 -2060.6 4527.6 3550.1 -4223 589.7 -2761.9 194.8 -476 -1073.3 -2714.4 -521.7 -1349.2 685.3 -1649 350.2 -1471.5
      -326.6 -583 1088.8 -499.8 2300.5 1688.4 4204.2 -291.7 2228 483.2 -1901.1 -581.9 -1271.2 -818.4 1073.4 -1095.6 -1111.9 -1987.8 872.9 484.5 -837.9
      -1473.1 -462.8 -666.5 -22 -755.4 110.3 -220.8 -712.7 751.5 -456.4 4125.6 1160.4 -44 -2307.8 -455.4 -77.1 2160.6 -16.9 255.4 594.8 1105.1 -950.7 1214.2
      1042.3 196.1 -641.8 -207.7 41.6 1195.7 -229.1 472.4 -40.3 721.6 -287.8 51.3`,
  },
  ganymede: { base: 2631, top: 1, table: '-716.8 49.3 22.2', range: 1500, pause: [2] },
  saturn: { base: 60268, top: 14, axial: true, table: '21141 1583 2262 95 10.3 17.4 -68.8 -15.5 -24.2 9 11.3 -2.8 -2.4 -0.8', range: 80000, pause: [22, 27], twin: true },
  uranus: {
    base: 25600, top: 4, range: 150000, pause: [18],
    table: '11278 10928 -16049 -9648 -12284 6405 1453 4220 -1265 2778 -1548 -4535 -2165 -6297 -3036 3388 -29 -2036 955 -3437 5588 -1154 8136 -2920',
  },
  neptune: { base: 24765, top: 3, table: '9732 3220 -9889 7448 664 11230 4499 -70 -6592 4098 -3669 -3581 1791 484 -770', range: 90000, pause: [26] },
} as const satisfies Partial<Record<BodyKind, Magnet>>;
export type MagnetKind = keyof typeof MAGNETS;
export const isMagnet = (kind: BodyKind): kind is MagnetKind => kind in MAGNETS;
export const magnetOf = (kind: MagnetKind): Magnet => MAGNETS[kind];
// 磁気圏の端までの距離の書き方。or は、2つの値のどちらか、というときに間に置く言葉
export function pauseOf(kind: MagnetKind, or = 'か'): string | null {
  const { pause, twin } = magnetOf(kind);
  return pause?.join(twin ? or : '〜') ?? null;
}

// 地面に垂直な成分の色。橙は磁力線が出る所、青は入る所で、0は色味のない灰色。両側の明るさの段を、そろえてある
export const FIELD_COLORS: readonly (readonly [value: number, color: string])[] = [
  [-1, '#8dc2fe'], [-0.66, '#419efe'], [-0.38, '#277fd6'], [-0.14, '#35669a'], [0, '#505154'], [0.14, '#914f2f'], [0.38, '#c5581c'], [0.66, '#ee7233'], [1, '#fea47c'],
];
// 強さの色。弱いほど暗く、強いほど明るい
export const STRENGTH_COLORS: typeof FIELD_COLORS = [
  [0, '#074f44'], [0.2, '#016d5e'], [0.4, '#0a8e7a'], [0.6, '#08b49b'], [0.8, '#43d9be'], [1, '#adfae8'],
];
export const LINE_COLORS = { out: '#ffa45e', level: '#f4f6fa', into: '#7fb8ff' } as const; // 磁力線の、地面から出る所・地面と平行な所・地面へ入る所

// 比べる表とカードに出す、計算ずみの値。係数からの計算と合うことは、tools/planets/check_magnetism.mjs が確かめる
export interface Sum {
  mean: number; // 強さの、表面全体の平均と、いちばん弱い所、強い所(nT)。木星・土星・天王星・海王星では、気圧が1気圧の高さ。地球は2027年
  least: number;
  most: number;
  moment: number | null; // 磁石としての大きさ(A m²)。いまも磁場を作っている天体だけ
  tilt: number | null;   // 棒磁石とみなした軸の、自転の軸との傾き(度)
  bound?: number;        // 傾きが小さくて測れないときの、測定から分かる上限(度)
}
export const SUMS: Record<MagnetKind, Sum> = {
  mercury: { mean: 273, least: 186, most: 722, moment: 2.76e19, tilt: 0, bound: 0.8 },
  earth: { mean: 42163, least: 22006, most: 66927, moment: 7.681e22, tilt: 9.1 },
  mars: { mean: 507, least: 1, most: 13070, moment: null, tilt: null },
  jupiter: { mean: 662705, least: 176969, most: 2188982, moment: 1.526e27, tilt: 10.3 },
  ganymede: { mean: 992, least: 719, most: 1437, moment: 1.309e20, tilt: 4.3 },
  saturn: { mean: 32441, least: 17962, most: 79160, moment: 4.628e25, tilt: 0, bound: 0.007 },
  uranus: { mean: 48659, least: 5208, most: 149296, moment: 3.767e24, tilt: 59.8 },
  neptune: { mean: 32434, least: 407, most: 89285, moment: 2.163e24, tilt: 46.9 },
};
export const levelOf = (kind: MagnetKind): string => (['jupiter', 'saturn', 'uranus', 'neptune'].includes(kind) ? '1気圧の高さ' : '地表'); // 値を出している面

export const SPAN = [1900, 2030] as const; // 地球の係数のある年。5年ごと
const STEP = 5;

// ---- 解説 ------------------------------------------------------------------

interface About {
  from: string; // もとにした測定
  text: string;
  sources: readonly (readonly [name: string, url: string])[];
}
const ICE: readonly [string, string] = ['天王星と海王星の磁場のまとめ(2020年)', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7658784/'];

// 磁場について書いてある天体。太陽に近い順
export const FIELDS = {
  mercury: {
    from: '周回した探査機メッセンジャーの測定',
    text: '強さは、地球の1%ほどしかありません。棒磁石の中心が、天体の中心から北へ約480 km(半径の約2割)ずれているので、北極の磁場は、南極の3倍あまりあります。自転の軸との傾きは0.8°より小さいとされ、ここでは0としています。磁場が弱く、太陽にも近いので、磁気圏は小さく、太陽の側では、中心から半径の1.45倍ほどの所で終わります。',
    sources: [
      ['水星の磁場のまとめ(2017年)', 'https://arxiv.org/abs/1701.05060'], ['メッセンジャーの測定(2012年)', 'https://doi.org/10.1029/2012JE004159'],
      ['磁気圏の大きさ(2019年)', 'https://arxiv.org/abs/1903.00577'],
    ],
  },
  venus: {
    from: '周回した探査機パイオニア・ヴィーナスの測定',
    text: '自分で作っている磁場は、見つかっていません。あるとしても、地球の10万分の1より弱いとされます。大きさも鉄の核も地球に似ているのに磁場がない理由は、核の熱が逃げにくくて対流が起きていないこと、核の中が層に分かれて混ざらないこと、核がもう固まっていることなどが考えられていますが、決まっていません。太陽の磁場が上空の大気とぶつかってできる、弱い磁場だけがあります。',
    sources: [['金星の研究のまとめ(2024年)', 'https://arxiv.org/abs/2404.07669'], ['NASA', 'https://science.nasa.gov/venus/venus-facts/']],
  },
  earth: {
    from: '世界の観測所と人工衛星の測定',
    text: '核の外側の、液体の鉄の流れが、いまも磁場を作っています。棒磁石とみなすと、自転の軸から約9°傾いています。実際には場所ごとの差が大きく、南アメリカでいちばん弱く、オーストラリアの南の海でいちばん強くて、3倍の差があります。磁場は年ごとに変わっていて、北磁極は、1900年にはカナダの北の海岸にあり、いまは北極海をシベリアの側へ動いています。ここでは、国際標準地球磁場(IGRF-14)の1900〜2030年の値を、日時に合わせて使います。',
    sources: [
      ['IGRF-14 の係数', 'https://doi.org/10.5281/zenodo.14012303'], ['IGRF-14 の論文(2026年)', 'https://nora.nerc.ac.uk/id/eprint/541883/1/s40623-025-02360-0.pdf'],
      ['磁極の位置(NOAA)', 'https://www.ncei.noaa.gov/products/wandering-geomagnetic-poles'], ['磁気圏の大きさ(2021年)', 'https://arxiv.org/abs/2103.16778'],
    ],
  },
  moon: {
    from: '周回した探査機と、アポロの宇宙飛行士の測定',
    text: 'いまは、磁場を作っていません。約42億〜36億年前の岩には、いまの地球と同じくらいの強さ(数十 µT)の磁場の中で固まった跡があり、19億〜8億年前の間に、磁場は消えたとされます。いまは、ところどころの岩に磁気が残っているだけで、アポロの4か所の着陸地点で測った値は、3〜327 nTでした。',
    sources: [['月の磁場が消えた時期(2020年)', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6938704/'], ['アポロの測定(1973年)', 'https://ntrs.nasa.gov/citations/19730018115']],
  },
  mars: {
    from: '周回した探査機マーズ・グローバル・サーベイヤーとメイブンの測定',
    text: 'いまは、全体の磁場を作っていません。数十億年前に磁場があったころの岩に、磁気が残っています。南半球の古い高地に強い所が集まり、キンメリア大陸には、地球の赤道での強さの3分の1をこえる所もあります。ヘラス盆地のような大きな衝突の跡や、タルシスの火山のあたりには、ほとんどありません。軌道から測った地図なので、約160 kmより細かい強弱は分かりません。着陸機インサイトが地面で測った磁場は、軌道からの予想の10倍もありました。',
    sources: [
      ['火星の地殻の磁場の模型(2019年)', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC8793354/'],
      ['インサイトの測定(NASA/JPL)', 'https://www.jpl.nasa.gov/news/a-year-of-surprising-science-from-nasas-insight-mars-mission/'],
    ],
  },
  jupiter: {
    from: '周回する探査機ジュノーの測定',
    text: '惑星の中で、いちばん強い磁場です。金属のようになった水素の流れが作っていると考えられています。北半球の中ほどに特に強い所があり、赤道のすぐ南には、「大青斑」(Great Blue Spot)とよばれる、磁力線が集まって入る所があります。昔の探査機の測定と比べると、磁場は少しずつ変わっていて、深さ3,000 kmまで吹く風が、大青斑の磁場を流しているためと考えられています。磁場の向きは、いまの地球と反対です。',
    sources: [
      ['木星の磁場の模型 JRM33(2022年)', 'https://doi.org/10.1029/2021JE007055'],
      ['磁場の変化(NASA/JPL)', 'https://www.jpl.nasa.gov/news/nasas-juno-finds-changes-in-jupiters-magnetic-field/'],
      ['磁気圏の大きさ(2025年)', 'https://arxiv.org/abs/2502.09186'],
    ],
  },
  ganymede: {
    from: '近くを通り過ぎた探査機ガリレオの測定',
    text: '自分で磁場を作っていることが分かっている、ただひとつの衛星です。中心の鉄の核が作っているとされます。木星の磁場の中にいるので、木星の磁気圏の中に、さらに小さな磁気圏ができています(赤道での直径は、半径の約4倍)。地下の海に流れる電流も、弱い磁場(強くても15.6 nT)を作ると考えられています。ここに描くのは、ガニメデ自身の磁場のうち、棒磁石の形の成分だけです。',
    sources: [
      ['ジュノーが通ったときの磁気圏の模型(2022年)', 'https://arxiv.org/abs/2211.14092'], ['ガリレオの測定(2002年)', 'https://doi.org/10.1006/icar.2002.6834'],
      ['NASA', 'https://science.nasa.gov/jupiter/jupiter-moons/ganymede/'],
    ],
  },
  saturn: {
    from: '周回した探査機カッシーニの測定',
    text: '磁場の軸が、自転の軸と、ほとんど完全にそろっています(傾きは0.007°より小さい)。磁気の赤道は、赤道から約2,800 km北へずれています。磁場を作る層の上に、流れのない層があり、細かい成分をならしているためと考えられています。磁石としての大きさは地球の約600倍ですが、惑星が大きいので、雲の高さでの強さは、地球の地表と同じくらいです。',
    sources: [['土星の磁場(2020年)', 'https://arxiv.org/abs/1911.06952'], ['磁気圏の大きさ', 'https://eprints.soton.ac.uk/358288/']],
  },
  uranus: {
    from: 'ボイジャー2号が1986年に通り過ぎたときの測定と、オーロラの位置',
    text: '自転の軸から約60°も傾き、中心からも、半径の3〜4割ずれています。このため、いちばん強い所には、いちばん弱い所の30倍近い強さがあります。深い中心ではなく、浅い所の、電気を通す流体が作っていると考えられています。近くでの測定は1回だけです。自転の速さの小さな誤差が積み重なるので、いま磁場がどの経度を向いているかは、この図からは分かりません。2025年には、自転の1周が、これまでの値より28秒長いと発表されました。',
    sources: [
      ['天王星の磁場の模型 AH5(2009年)', 'https://doi.org/10.1029/2009JA014394'], ICE,
      ['自転の測り直し(NASA)', 'https://science.nasa.gov/missions/hubble/hubble-helps-determine-uranus-rotation-rate-with-unprecedented-precision/'],
    ],
  },
  neptune: {
    from: 'ボイジャー2号が1989年に通り過ぎたときの測定',
    text: '自転の軸から約47°傾き、中心からは、半径の約半分もずれています。磁場は南半球の中ほどで強く、いちばん弱い所との差は、100倍をこえます。天王星と同じように、浅い所の、電気を通す流体が作っていると考えられています。測定は1回だけなので、細かい成分と、いま磁場がどの経度を向いているかは、分かりません。',
    sources: [['海王星の磁場の模型 O8(1991年)', 'https://doi.org/10.1029/91JA01165'], ['海王星の磁気圏(2022年)', 'https://iopscience.iop.org/article/10.3847/PSJ/ac5967'], ICE],
  },
} as const satisfies Partial<Record<BodyKind, About>>;
export type FieldKind = keyof typeof FIELDS;
export const FIELDED = Object.keys(FIELDS) as FieldKind[];
export const hasField = (kind: BodyKind): kind is FieldKind => kind in FIELDS;
export const aboutField = (kind: FieldKind): About => FIELDS[kind];

export const unitOf = (kind: MagnetKind): 'nT' | 'µT' => (magnetOf(kind).range < 1e4 ? 'nT' : 'µT'); // その天体の強さを書くときの単位

// 値を読むときの、断り書き
export function noteOf({ kind, year }: Magnetism): string {
  if (kind === 'earth') return `国際標準地球磁場の、${Math.floor(year!)}年の値`;
  if (kind === 'mars') return '軌道から測った値。地面では何倍も違いうる';
  if (kind === 'uranus' || kind === 'neptune') return 'いまどの経度を向いているかは、不明';
  return kind === 'ganymede' ? 'ガニメデ自身の磁場だけの値' : '';
}

// 磁場の成り立ちを、ひとことで
export const originOf = (kind: FieldKind): string => (!isMagnet(kind) ? (kind === 'moon' ? '岩にわずかに残っている' : 'なし') : magnetOf(kind).crust ? '岩に残っている' : 'いまも作られている');

// ---- 係数 ------------------------------------------------------------------

// g10 g11 h11 g20 … の順の値を、番号で引ける形に直す
function arrange(kind: MagnetKind, values: ArrayLike<number>): Coefficients {
  const { base, top, axial } = magnetOf(kind);
  const count = place(top, top) + 1;
  const [g, h] = [new Float64Array(count), new Float64Array(count)];
  for (let n = 1, i = 0; n <= top; n++) {
    for (let m = 0; m <= (axial ? 0 : n); m++) {
      g[place(n, m)] = values[i++];
      if (m) h[place(n, m)] = values[i++];
      // 天王星の磁場の研究では、自転の向きから決めた北極を使う。ここの地図の北極とは反対なので、上下をひっくり返す
      if (kind === 'uranus') {
        if ((n + m) % 2) g[place(n, m)] *= -1;
        else h[place(n, m)] *= -1;
      }
    }
  }
  return { top, radius: base / BODIES[kind].equator, g, h };
}

const sets = new Map<MagnetKind, Coefficients[]>(); // 読み終えた係数。地球は5年ごとに1つ、ほかは1つ
const loads = new Map<MagnetKind, Promise<void>>();

// tools/planets/magnetism.py が作ったファイルを読む。1つの数を4つに分けて、桁ごとに並べてある
async function numbers(kind: MagnetKind): Promise<Int32Array> {
  const reply = await fetch(`${import.meta.env.BASE_URL}planets/${kind}-field.bin`);
  if (!reply.ok || !reply.body) throw new Error(`${kind}-field: ${reply.status}`);
  const bytes = new Uint8Array(await new Response(reply.body.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  const count = bytes.length / 4;
  return Int32Array.from({ length: count }, (_, i) => bytes[i] | (bytes[count + i] << 8) | (bytes[2 * count + i] << 16) | (bytes[3 * count + i] << 24));
}

async function read(kind: MagnetKind): Promise<void> {
  const { table } = magnetOf(kind);
  if (table) {
    sets.set(kind, [arrange(kind, table.split(/\s+/).map(Number))]);
    return;
  }
  const values = await numbers(kind);
  if (kind === 'mars') {
    sets.set(kind, [arrange(kind, Float64Array.from(values, (v) => v / 10000))]);
    return;
  }
  const years = (SPAN[1] - SPAN[0]) / STEP + 1;
  const count = values.length / years;
  for (let i = 0; i < count; i++) for (let k = 1; k < years; k++) values[i * years + k] += values[i * years + k - 1]; // 前の年代との差で入っている
  sets.set(kind, Array.from({ length: years }, (_, k) => arrange(kind, Float64Array.from({ length: count }, (_, i) => values[i * years + k] / 100))));
}

// 係数を用意する。失敗したら、次に呼ばれたときに、もう一度読む
export function loadMagnet(kind: MagnetKind): Promise<void> {
  let load = loads.get(kind);
  if (!load) {
    load = read(kind);
    loads.set(kind, load);
    load.catch(() => loads.delete(kind));
  }
  return load;
}

// 日時を、小数を付けた西暦の年にする。係数のある範囲に収める
export function yearOf(date: number): number {
  const year = new Date(date).getUTCFullYear();
  const start = Date.UTC(year, 0, 1);
  return Math.min(SPAN[1], Math.max(SPAN[0], year + (date - start) / (Date.UTC(year + 1, 0, 1) - start)));
}

function blend(from: Coefficients, to: Coefficients, share: number): Coefficients {
  const mix = (a: Float64Array, b: Float64Array) => a.map((value, i) => value + (b[i] - value) * share);
  return { ...from, g: mix(from.g, to.g), h: mix(from.h, to.h) };
}

// ---- 磁場 ------------------------------------------------------------------

// ある地点の磁場。地面に対する向きで表す
export interface Reading {
  size: number;  // 強さ(nT)
  up: number;    // 真上・真北・真東の向きの成分(nT)
  north: number;
  east: number;
  dip: number;   // 伏角: 水平から下へ傾く角度(度)
  turn: number;  // 偏角: 水平の成分の、真北から東へ回る角度(度)。方位磁針のN極は、この向きを指す
}

export class Magnetism {
  readonly dipole: Dipole;
  private readonly sum: Harmonics;
  private readonly figure;

  constructor(readonly kind: MagnetKind, readonly model: Coefficients, readonly year: number | null) {
    this.figure = figureOf(kind);
    this.sum = new Harmonics(model);
    this.dipole = dipoleOf(model, BODIES[kind].mean / BODIES[kind].equator);
  }

  at({ lat, lon }: Spot): Reading {
    const { sum } = this;
    const { r, sin, cos, lean } = groundAt(this.figure, lat);
    sum.row(r, sin, cos);
    sum.turn((lon * Math.PI) / 180);
    const [c, s] = [Math.cos(lean), Math.sin(lean)];
    const [up, north, east] = [sum.up * c + sum.north * s, sum.north * c - sum.up * s, sum.east];
    const degrees = 180 / Math.PI;
    return { size: Math.hypot(up, north, east), up, north, east, dip: Math.atan2(-up, Math.hypot(north, east)) * degrees, turn: Math.atan2(east, north) * degrees };
  }

  // 磁石としての大きさ(A m²)
  get moment(): number {
    return 1e7 * this.dipole.size * 1e-9 * (1000 * magnetOf(this.kind).base) ** 3;
  }

  // 磁力線が出る極と、入る極
  get poles(): { out: Spot; into: Spot } {
    const { lat, lon, outward } = this.dipole;
    const [north, south] = [{ lat, lon }, { lat: -lat, lon: lon > 0 ? lon - 180 : lon + 180 }];
    return outward ? { out: north, into: south } : { out: south, into: north };
  }

  // 双極子の中心の、天体の中心からのずれ(km)と、そのうち北へのずれ
  get offset(): { km: number; north: number } {
    const [x, y, z] = this.dipole.centre;
    const { equator } = BODIES[this.kind];
    return { km: Math.hypot(x, y, z) * equator, north: y * equator };
  }
}

const made = new Map<MagnetKind, { date: number; field: Magnetism }>();

// その日時の磁場。係数を読み終えるまでは null。地球の係数は、5年ごとの値の間を、直線でつなぐ
export function magnetismOf(kind: MagnetKind, date: number): Magnetism | null {
  const set = sets.get(kind);
  if (!set) return null;
  const last = made.get(kind);
  if (last && (set.length === 1 || Math.abs(last.date - date) < 864e5)) return last.field;
  const year = yearOf(date);
  const at = (year - SPAN[0]) / STEP;
  const i = Math.min(set.length - 2, Math.floor(at));
  const field = set.length === 1 ? new Magnetism(kind, set[0], null) : new Magnetism(kind, blend(set[i], set[i + 1], at - i), year);
  made.set(kind, { date, field });
  return field;
}

// 磁力線が地面に垂直になる所。地球では、北磁極と南磁極。水平の成分が0になる所を、ニュートン法で探す
export function dipPole(field: Magnetism, north: boolean): Spot {
  const way = north ? 1 : -1;
  const { lat, lon } = field.dipole;
  // 極を真ん中に置いた平面で、位置と、水平の成分を表す
  const spot = ([x, y]: readonly number[]): Spot => ({ lat: way * (90 - Math.hypot(x, y)), lon: (Math.atan2(y, x) * 180) / Math.PI });
  const flat = (at: readonly number[]): [number, number] => {
    const { north: n, east: e } = field.at(spot(at));
    const l = Math.atan2(at[1], at[0]);
    return [-way * n * Math.cos(l) - e * Math.sin(l), -way * n * Math.sin(l) + e * Math.cos(l)];
  };
  const turn = ((lon + (north ? 0 : 180)) * Math.PI) / 180;
  let at = [(90 - lat) * Math.cos(turn), (90 - lat) * Math.sin(turn)];
  for (let i = 0; i < 40; i++) {
    const h = 0.02;
    const [a, b, c] = [flat(at), flat([at[0] + h, at[1]]), flat([at[0], at[1] + h])];
    const [xx, yx, xy, yy] = [(b[0] - a[0]) / h, (b[1] - a[1]) / h, (c[0] - a[0]) / h, (c[1] - a[1]) / h];
    const det = xx * yy - xy * yx;
    const step = [(a[0] * yy - a[1] * xy) / det, (a[1] * xx - a[0] * yx) / det];
    const size = Math.hypot(step[0], step[1]);
    const part = Math.min(1, 4 / size); // 遠くへ飛ばないように
    at = [at[0] - step[0] * part, at[1] - step[1] * part];
    if (size < 1e-6) break;
  }
  return spot(at);
}

// ---- 表 --------------------------------------------------------------------

const digits = (value: number, count: number) => Number(value.toFixed(count));

// 地球の磁極の、5年ごとの位置
export function polePath(): { year: number; north: Spot; south: Spot; dipole: Dipole }[] {
  return (sets.get('earth') ?? []).map((set, i) => {
    const year = SPAN[0] + STEP * i;
    const field = new Magnetism('earth', set, year);
    return { year, north: dipPole(field, true), south: dipPole(field, false), dipole: field.dipole };
  });
}

// 地球のある地点の、5年ごとの磁場
export function seriesOf(spot: Spot): { year: number; reading: Reading }[] {
  return (sets.get('earth') ?? []).map((set, i) => {
    const year = SPAN[0] + STEP * i;
    return { year, reading: new Magnetism('earth', set, year).at(spot) };
  });
}

export function polesCsv(): string {
  return toCsv([
    ['年', '北磁極の緯度(度)', '北磁極の経度(度、東が正)', '南磁極の緯度(度)', '南磁極の経度(度、東が正)', '棒磁石とみなした軸の北の端の緯度(度、中心から測った角度)', 'その経度(度、東が正)', '棒磁石の強さ(nT)'],
    ...polePath().map(({ year, north, south, dipole }) => [year, digits(north.lat, 3), digits(north.lon, 3), digits(south.lat, 3), digits(south.lon, 3), digits(dipole.lat, 3), digits(dipole.lon, 3), digits(dipole.size, 1)]),
  ]);
}

const PARTS = ['強さ(nT)', '真上の向きの成分(nT)', '北向きの成分(nT)', '東向きの成分(nT)', '伏角(度、下向きが正)', '偏角(度、東が正)'];
const partsOf = ({ size, up, north, east, dip, turn }: Reading): number[] => [...[size, up, north, east].map((value) => digits(value, 1)), digits(dip, 2), digits(turn, 2)];

export const seriesCsv = (spot: Spot): string => toCsv([
  ['年', '緯度(度)', '経度(度、東が正)', ...PARTS],
  ...seriesOf(spot).map(({ year, reading }) => [year, digits(spot.lat, 3), digits(spot.lon, 3), ...partsOf(reading)]),
]);

// 地表の5度ごとの値
export function gridCsv(field: Magnetism): string {
  const rows: (string | number)[][] = [];
  for (let lat = 90; lat >= -90; lat -= 5) {
    for (let lon = -180; lon < 180; lon += 5) {
      rows.push([lat, lon, ...partsOf(field.at({ lat, lon }))]);
    }
  }
  return toCsv([['緯度(度)', '経度(度、東が正)', ...PARTS], ...rows]);
}

// 係数。シュミットの準正規化
export function coefficientsCsv({ kind, model: { g, h, top }, year }: Magnetism): string {
  const { base } = magnetOf(kind);
  const note = [`基準の半径 ${base} km`, year === null ? '' : `${year.toFixed(2)}年`, kind === 'uranus' ? '国際天文学連合の北極に合わせて、論文の値の符号を直したもの' : ''].filter(Boolean).join('、');
  const rows: (string | number)[][] = [];
  for (let n = 1; n <= top; n++) for (let m = 0; m <= n; m++) rows.push([n, m, digits(g[place(n, m)], 3), digits(h[place(n, m)], 3), rows.length ? '' : note]);
  return toCsv([['n', 'm', 'g(nT)', 'h(nT)', '備考'], ...rows]);
}

// 全部の天体のまとめ
export function fieldsCsv(all: readonly { field: Magnetism; map: FieldMap }[]): string {
  const earth = all.find(({ field }) => field.kind === 'earth')!.field.moment;
  const peak = ({ lat, lon, size }: Peak) => [digits(size, 0), digits(lat, 1), digits(lon, 1)];
  return toCsv([
    [
      '天体', '磁場の成り立ち', 'もとにした測定', '係数の次数の上限', '年', '磁石としての大きさ(A m2)', '地球を1とした大きさ', '棒磁石の、磁気の赤道での強さ(nT)', '自転の軸との傾き(度)',
      '軸の北の端の緯度(度、中心から測った角度)', '軸の北の端の経度(度、東が正)', '北の端での磁力線', '棒磁石の中心のずれ(km)', '半径に対する割合',
      '地表の強さの平均(nT)', 'いちばん強い所(nT)', 'その緯度(度)', 'その経度(度)', 'いちばん弱い所(nT)', 'その緯度(度)', 'その経度(度)', '磁気圏の太陽の側の端(半径)', '出典',
    ],
    ...FIELDED.map((kind) => {
      const { from, sources } = aboutField(kind);
      const links = sources.map(([, url]) => url).join(' ');
      const found = all.find(({ field }) => field.kind === kind);
      const head = [BODIES[kind].name, originOf(kind), from];
      if (!found || !isMagnet(kind)) return [...head, ...Array<string>(19).fill(''), links];
      const { field, map } = found;
      const { crust, top } = magnetOf(kind);
      const { dipole, offset, moment, year } = field;
      const bar = crust ? Array<string>(9).fill('') : [
        moment.toExponential(3), Number((moment / earth).toPrecision(3)), digits(dipole.size, 1), digits(dipole.tilt, 2), digits(dipole.lat, 2), dipole.tilt ? digits(dipole.lon, 2) : '', dipole.outward ? '出る' : '入る',
        digits(offset.km, 0), digits(offset.km / BODIES[kind].equator, 3),
      ];
      return [...head, top, year === null ? '' : digits(year, 2), ...bar, digits(map.mean, 0), ...peak(map.most), ...peak(map.least), pauseOf(kind) ?? '', links];
    }),
  ]);
}
