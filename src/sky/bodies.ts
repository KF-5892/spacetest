import { MASS } from './elements';
import { SATELLITES, SATELLITE_MASS } from './satellites';

// ============================================================
// 8つの惑星と、主な衛星の、大きさ・重さ・向き。出典は docs/06_planets.md
//  - 惑星と月の半径、北極の向き、自転: 国際天文学連合(IAU)の作業部会の値(2015年版)
//  - 月のほかの衛星の半径: 同じ作業部会の2009年版。いつも同じ面を惑星へ向けるので、向きは軌道から求める(orbits.ts)
//  - 質量: JPL の天体暦 DE421 の定数と、衛星暦の説明にある値
//  - 重力・脱出速度・密度は、上の値から計算する
// ============================================================

export const PLANETS = ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'] as const;
export type PlanetKind = (typeof PLANETS)[number];
export type SatelliteKind = keyof typeof SATELLITES; // 月のほかの衛星
export type MoonKind = 'moon' | SatelliteKind;
export type BodyKind = PlanetKind | MoonKind;

// 衛星と、それが回る惑星。惑星に近い順
const HOME: Record<MoonKind, PlanetKind> = {
  moon: 'earth', phobos: 'mars', deimos: 'mars', io: 'jupiter', europa: 'jupiter', ganymede: 'jupiter', callisto: 'jupiter',
  mimas: 'saturn', enceladus: 'saturn', tethys: 'saturn', dione: 'saturn', rhea: 'saturn', titan: 'saturn', iapetus: 'saturn',
  miranda: 'uranus', ariel: 'uranus', umbriel: 'uranus', titania: 'uranus', oberon: 'uranus', triton: 'neptune',
};
export const MOONS = Object.keys(HOME) as MoonKind[];
export const SYSTEMS: Record<PlanetKind, readonly MoonKind[]> = Object.fromEntries(
  PLANETS.map((planet) => [planet, MOONS.filter((moon) => HOME[moon] === planet)]),
) as Record<PlanetKind, MoonKind[]>;
export const isMoon = (kind: BodyKind): kind is MoonKind => kind in HOME;
export const isSatellite = (kind: BodyKind): kind is SatelliteKind => kind in SATELLITES;
export const homeOf = (kind: BodyKind): PlanetKind => (isMoon(kind) ? HOME[kind] : kind); // 衛星なら、回っている惑星

export const KM_PER_UNIT = 127.42; // 宇宙での1単位の長さ。地球の半径を50単位とする
export const LIGHT_SPEED = 299792.458; // km/s
export const AU_KM = 149597870.7;
const G = 6.6743e-20; // km3/kg/s2

export interface BodyData {
  name: string;
  latin: string;
  equator: number; // 赤道半径(km)。惑星に引かれて伸びた衛星では、惑星へ向いた、いちばん長い半径
  across?: number; // それに直角な向きの、赤道の半径(km)。同じなら省く
  polar: number;   // 極半径(km)
  mean: number;    // 平均半径(km)
  heat: string; // 気温
  air: string;  // 空気の成分
  press: string; // 気圧
}

export interface SatelliteData extends BodyData {
  across: number;
  shine: number; // 光を反射する割合(幾何アルベド)
  found: string; // 見つけた人と年
}

export interface PlanetData extends BodyData {
  pole: [number, number, number, number]; // 北極の赤経・その100年あたりの変化・赤緯・その変化(度)
  spin: [number, number]; // 2000年1月1日正午の本初子午線の角度と、1日あたりの回転(度)。負は、逆向きの自転
  moons: number; // 公式に認められた衛星の数(NASA のページ、2026年8〜11月の時点)
  ring: string;
  star: string; // 天の北極にいちばん近い、3.5等より明るい星と、その間の角度(tools/sky/check.mjs で確かめる)
}

// 衛星の、惑星へ向いた半径・それに直角な向きの赤道の半径・極半径(km)
const satellite = (name: string, latin: string, [equator, across, polar]: [number, number, number], shine: number, found: string, heat = '', air = '', press = 'ほぼ0'): SatelliteData =>
  ({ name, latin, equator, across, polar, mean: Math.cbrt(equator * across * polar), shine, found, heat, air, press });

export const BODIES: Record<PlanetKind | 'moon', PlanetData> & Record<SatelliteKind, SatelliteData> = {
  mercury: {
    name: '水星', latin: 'Mercury', equator: 2440.53, polar: 2438.26, mean: 2439.4,
    pole: [281.0103, -0.0328, 61.4155, -0.0049], spin: [329.5988, 6.1385108],
    moons: 0, heat: '−180〜430℃', air: 'ほぼ真空(酸素・ナトリウム・水素)', press: 'ほぼ0', ring: 'なし', star: 'アルタイス 7.0°',
  },
  venus: {
    name: '金星', latin: 'Venus', equator: 6051.8, polar: 6051.8, mean: 6051.8,
    pole: [272.76, 0, 67.16, 0], spin: [160.2, -1.4813688],
    moons: 0, heat: '464℃', air: '二酸化炭素', press: '93気圧', ring: 'なし', star: 'アルタイス 5.9°',
  },
  earth: {
    name: '地球', latin: 'Earth', equator: 6378.1366, polar: 6356.7519, mean: 6371.0084,
    pole: [0, -0.641, 90, -0.557], spin: [190.147, 360.9856235],
    moons: 1, heat: '平均15℃', air: '窒素・酸素', press: '1気圧', ring: 'なし', star: '北極星 0.6°',
  },
  moon: {
    name: '月', latin: 'Moon', equator: 1737.4, polar: 1737.4, mean: 1737.4,
    pole: [269.9949, 0.0031, 66.5392, 0.013], spin: [38.3213, 13.17635815],
    moons: 0, heat: '−180〜120℃', air: 'ほぼ真空', press: 'ほぼ0', ring: 'なし', star: 'アルタイス 5.9°',
  },
  mars: {
    name: '火星', latin: 'Mars', equator: 3396.19, polar: 3376.2, mean: 3389.5,
    pole: [317.681, -0.106, 52.887, -0.061], spin: [176.63, 350.89198226],
    moons: 2, heat: 'およそ−65℃', air: '二酸化炭素', press: '0.006気圧', ring: 'なし', star: 'デネブ 9.0°',
  },
  jupiter: {
    name: '木星', latin: 'Jupiter', equator: 71492, polar: 66854, mean: 69911,
    pole: [268.056595, -0.006499, 64.495303, 0.002413], spin: [284.95, 870.536],
    moons: 115, heat: '−110℃(1気圧の高さ)', air: '水素・ヘリウム', press: '地面がない', ring: 'ごく薄い', star: 'アルディバ 4.7°',
  },
  saturn: {
    name: '土星', latin: 'Saturn', equator: 60268, polar: 54364, mean: 58232,
    pole: [40.589, -0.036, 83.537, -0.004], spin: [38.9, 810.7939024],
    moons: 293, heat: '−140℃(1気圧の高さ)', air: '水素・ヘリウム', press: '地面がない', ring: '大きな輪', star: '北極星 5.7°',
  },
  uranus: {
    name: '天王星', latin: 'Uranus', equator: 25559, polar: 24973, mean: 25362,
    pole: [257.311, 0, -15.175, 0], spin: [203.81, -501.1600928],
    moons: 29, heat: '−195℃(1気圧の高さ)', air: '水素・ヘリウム・メタン', press: '地面がない', ring: '細い輪が13本', star: 'サビク 0.6°',
  },
  neptune: {
    name: '海王星', latin: 'Neptune', equator: 24764, polar: 24341, mean: 24622,
    pole: [299.36, 0, 43.46, 0], spin: [249.978, 541.1397757],
    moons: 16, heat: '−200℃(1気圧の高さ)', air: '水素・ヘリウム・メタン', press: '地面がない', ring: '薄い輪が5本', star: 'ファワリス 3.2°',
  },
  phobos: satellite('フォボス', 'Phobos', [13, 11.4, 9.1], 0.06, 'A. ホール 1877年', '−112〜−4℃', 'なし'),
  deimos: satellite('ダイモス', 'Deimos', [7.8, 6, 5.1], 0.06, 'A. ホール 1877年', '', 'なし'),
  io: satellite('イオ', 'Io', [1829.4, 1819.4, 1815.7], 0.63, 'ガリレオ 1610年', '', '薄い二酸化硫黄'),
  europa: satellite('エウロパ', 'Europa', [1562.6, 1560.3, 1559.5], 0.67, 'ガリレオ 1610年', '', 'ごく薄い酸素'),
  ganymede: satellite('ガニメデ', 'Ganymede', [2631.2, 2631.2, 2631.2], 0.43, 'ガリレオ 1610年', '−183〜−113℃(昼)', 'ごく薄い酸素'),
  callisto: satellite('カリスト', 'Callisto', [2410.3, 2410.3, 2410.3], 0.17, 'ガリレオ 1610年', '', 'ごく薄い二酸化炭素'),
  mimas: satellite('ミマス', 'Mimas', [207.8, 196.7, 190.6], 0.6, 'W. ハーシェル 1789年'),
  enceladus: satellite('エンケラドス', 'Enceladus', [256.6, 251.4, 248.3], 1.04, 'W. ハーシェル 1789年', '−201℃'),
  tethys: satellite('テティス', 'Tethys', [538.4, 528.3, 526.3], 0.8, 'G. カッシーニ 1684年', '−187℃'),
  dione: satellite('ディオネ', 'Dione', [563.4, 561.3, 559.6], 0.6, 'G. カッシーニ 1684年', '−186℃'),
  rhea: satellite('レア', 'Rhea', [765, 763.1, 762.4], 0.6, 'G. カッシーニ 1672年', '−220〜−174℃', 'ごく薄い酸素と二酸化炭素'),
  titan: satellite('タイタン', 'Titan', [2575.15, 2574.78, 2574.47], 0.2, 'ホイヘンス 1655年', '−179℃', '窒素95%・メタン5%', '1.45気圧'),
  iapetus: satellite('イアペトゥス', 'Iapetus', [745.7, 745.7, 712.1], 0.6, 'G. カッシーニ 1671年'),
  miranda: satellite('ミランダ', 'Miranda', [240.4, 234.2, 232.9], 0.27, 'G. カイパー 1948年'),
  ariel: satellite('アリエル', 'Ariel', [581.1, 577.9, 577.7], 0.34, 'W. ラッセル 1851年'),
  umbriel: satellite('ウンブリエル', 'Umbriel', [584.7, 584.7, 584.7], 0.18, 'W. ラッセル 1851年'),
  titania: satellite('チタニア', 'Titania', [788.9, 788.9, 788.9], 0.27, 'W. ハーシェル 1787年'),
  oberon: satellite('オベロン', 'Oberon', [761.4, 761.4, 761.4], 0.24, 'W. ハーシェル 1787年'),
  triton: satellite('トリトン', 'Triton', [1352.6, 1352.6, 1352.6], 0.7, 'W. ラッセル 1846年', '−235℃', '薄い窒素'),
};

export const massOf = (kind: BodyKind): number => (isSatellite(kind) ? SATELLITE_MASS[kind] : MASS[kind]); // 10の24乗kg

// 宇宙での半径(単位)。地球は平均半径で50とし、ほかの天体も同じ縮尺にする
export function radiusOf(kind: BodyKind): number {
  const { equator, mean } = BODIES[kind];
  return (kind === 'earth' || kind === 'mars' ? mean : equator) / KM_PER_UNIT;
}

// 重力と脱出速度を求める半径(km)。惑星と月は赤道、形のゆがんだ衛星は平均
const ground = (kind: BodyKind): number => BODIES[kind][isSatellite(kind) ? 'mean' : 'equator'];

// 地面での重力(m/s2)。自転で軽くなる分は含まない
export function gravity(kind: BodyKind): number {
  return (1000 * G * massOf(kind) * 1e24) / ground(kind) ** 2;
}

// 脱出速度(km/s)
export function escape(kind: BodyKind): number {
  return Math.sqrt((2 * G * massOf(kind) * 1e24) / ground(kind));
}

// 密度(g/cm3)
export function density(kind: BodyKind): number {
  return (massOf(kind) * 1e12) / ((4 / 3) * Math.PI * BODIES[kind].mean ** 3);
}

// 自転の周期(時間)。負は、逆向き
export function rotation(kind: PlanetKind | 'moon'): number {
  return (24 * 360) / BODIES[kind].spin[1];
}
