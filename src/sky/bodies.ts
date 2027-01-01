import { MASS } from './elements';

// ============================================================
// 8つの惑星と月の、大きさ・重さ・向き。出典は docs/06_planets.md
//  - 半径、北極の向き、自転: 国際天文学連合(IAU)の作業部会の値(2015年版)
//  - 質量: JPL の天体暦 DE421 の定数
//  - 重力・脱出速度・密度は、上の値から計算する
// ============================================================

export const PLANETS = ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'] as const;
export type PlanetKind = (typeof PLANETS)[number];
export type BodyKind = PlanetKind | 'moon';

export const KM_PER_UNIT = 127.42; // 宇宙での1単位の長さ。地球の半径を50単位とする
export const LIGHT_SPEED = 299792.458; // km/s
export const AU_KM = 149597870.7;
const G = 6.6743e-20; // km3/kg/s2

export interface BodyData {
  name: string;
  latin: string;
  equator: number; // 赤道半径(km)
  polar: number;   // 極半径(km)
  mean: number;    // 平均半径(km)
  pole: [number, number, number, number]; // 北極の赤経・その100年あたりの変化・赤緯・その変化(度)
  spin: [number, number]; // 2000年1月1日正午の本初子午線の角度と、1日あたりの回転(度)。負は、逆向きの自転
  moons: number; // 公式に認められた衛星の数(NASA のページ、2026年8〜11月の時点)
  heat: string; // 気温
  air: string;  // 空気の成分
  press: string; // 気圧
  ring: string;
  star: string; // 天の北極にいちばん近い、3.5等より明るい星と、その間の角度(tools/sky/check.mjs で確かめる)
}

export const BODIES: Record<BodyKind, BodyData> = {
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
};

// 宇宙での半径(単位)。地球は平均半径で50とし、ほかの天体も同じ縮尺にする
export function radiusOf(kind: BodyKind): number {
  const { equator, mean } = BODIES[kind];
  return (kind === 'earth' || kind === 'mars' ? mean : equator) / KM_PER_UNIT;
}

// 赤道での重力(m/s2)。自転で軽くなる分は含まない
export function gravity(kind: BodyKind): number {
  return (1000 * G * MASS[kind] * 1e24) / BODIES[kind].equator ** 2;
}

// 脱出速度(km/s)
export function escape(kind: BodyKind): number {
  return Math.sqrt((2 * G * MASS[kind] * 1e24) / BODIES[kind].equator);
}

// 密度(g/cm3)
export function density(kind: BodyKind): number {
  return (MASS[kind] * 1e12) / ((4 / 3) * Math.PI * BODIES[kind].mean ** 3);
}

// 自転の周期(時間)。負は、逆向き
export function rotation(kind: BodyKind): number {
  return (24 * 360) / BODIES[kind].spin[1];
}
