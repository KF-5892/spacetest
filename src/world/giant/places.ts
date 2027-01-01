import type { Giant } from '../../giantair';
import type { Spot } from '../charted';
import type { DeckSpec } from './deck';

// 巨大惑星の大気に降りる場所。雲の層の気圧は、観測か、観測に合わせた計算による(docs/05_atmosphere.md)。
// 雲の形・厚さ・すき間の広さと、いちばん上の層より下の雲の色は、近くから写した写真がないので、想像で決めた

export interface GiantPlace {
  id: string;
  body: Giant;
  label: string;
  short: string; // 降りる場所の一覧に出す、短い名前
  centre: Spot;  // 緯度は、表面に垂直な向きから測る
  start: { km: number; way: number; tilt: number }; // 降りた直後の高さと、見る方角(北から東回りの度)、見上げる角度
  sun: { date: number | null; turn: number }; // 日ざしの季節を決める日付(null なら、今見ている日付)と、真昼からどれだけ太陽が西へ回った時刻か(度)
  gap?: { at: Spot; reach: readonly [east: number, south: number] }; // 雲の切れ目の中心と、東西・南北の半径(km)
  last?: { name: string; at: Spot; hpa: number }; // 探査機が、最後に測った所
  decks: readonly DeckSpec[]; // 上から順に
}

const FULL = [1.5, 1.5] as const; // すき間のない雲
const MAP = [1, 1, 1, 0] as const; // 惑星の地図の色で描く

// 木星の、アンモニアの氷の雲、水硫化アンモニウムの雲、水の雲
const AMMONIA: DeckSpec = {
  name: 'アンモニアの氷の雲', bars: [570, 800], cover: FULL, thick: [9, 9], tall: [1, 1], soft: 0.1, relief: [2600, 2600, 4600, 520], scale: [910, 187, 47, 8.7], stretch: 2.4,
  paint: MAP, low: [0.68, 0.59, 0.52], high: [1.16, 1.15, 1.13],
};
const BROWN: DeckSpec = {
  name: '水硫化アンモニウムの雲', bars: [1300, 2300], cover: FULL, thick: [9, 9], tall: [1, 1], soft: 0.1, relief: [3600, 3200, 6200, 700], scale: [1130, 236, 61, 11], stretch: 2.2,
  paint: [0.66, 0.43, 0.26, 1], low: [0.6, 0.53, 0.48], high: [1.14, 1.12, 1.08],
};
const WATER: DeckSpec = {
  name: '水の雲', bars: [5000, 6000], cover: FULL, thick: [14, 14], tall: [1, 1], soft: 0.1, relief: [4200, 4200, 9000, 1000], scale: [1370, 310, 83, 14], stretch: 1.6,
  paint: [0.7, 0.8, 0.9, 1], low: [0.52, 0.58, 0.66], high: [1.14, 1.14, 1.14],
};

export const GIANT_PLACES: readonly GiantPlace[] = [
  {
    id: 'redspot', body: 'jupiter', label: '大赤斑', short: '大赤斑', centre: { lat: -22.5, lon: 37.8 },
    start: { km: 45, way: 300, tilt: -9 }, sun: { date: null, turn: 58 },
    decks: [AMMONIA, BROWN, WATER],
  },
  {
    id: 'galileo', body: 'jupiter', label: 'ガリレオ探査機の突入地点', short: 'ガリレオ探査機', centre: { lat: 6.57, lon: -5.02 },
    start: { km: 45, way: 200, tilt: -14 }, sun: { date: Date.UTC(1995, 11, 7), turn: 58 },
    gap: { at: { lat: 7.35, lon: -6.2 }, reach: [5000, 1500] },
    last: { name: '探査機の最後の測定', at: { lat: 6.57, lon: -5.02 }, hpa: 21700 },
    decks: [
      { ...AMMONIA, bars: [500, 800], cover: [0.27, 1.5], thick: [0.45, 9], tall: [0.07, 1], soft: 0.2, stretch: 3.8, paint: [0.9, 0.86, 0.78, 0.6] },
      { ...BROWN, bars: [1300, 1600], cover: [0.46, 1.5], thick: [0.55, 9], tall: [0.22, 1], soft: 0.34, stretch: 3.4 },
      { ...WATER, cover: [-0.3, 1.5] },
    ],
  },
  {
    id: 'cassini', body: 'saturn', label: 'カッシーニが最後に入った緯度', short: 'カッシーニの緯度', centre: { lat: 10, lon: 0 },
    start: { km: 95, way: 130, tilt: 6 }, sun: { date: Date.UTC(2017, 8, 15), turn: 15 },
    decks: [
      { ...AMMONIA, bars: [700, 1300], relief: [4600, 3600, 4200, 380], scale: [1510, 283, 67, 12.1], stretch: 3.4, low: [0.84, 0.79, 0.72], high: [1.08, 1.08, 1.06] },
      { ...BROWN, name: '下の雲の層', bars: [2700, 4500], relief: [6200, 5200, 9000, 900], scale: [1630, 331, 83, 15], paint: [0.66, 0.5, 0.33, 1] },
    ],
  },
  {
    id: 'uranus', body: 'uranus', label: '天王星の北の極冠のふち', short: '極冠のふち', centre: { lat: 47, lon: 0 },
    start: { km: 45, way: 200, tilt: -8 }, sun: { date: null, turn: 140 },
    decks: [
      { ...AMMONIA, name: 'もやの層', bars: [1100, 1300], thick: [6, 6], relief: [2600, 1600, 900, 60], scale: [890, 173, 53, 9.7], stretch: 3.6, low: [0.84, 0.92, 1], high: [0.95, 1.02, 1.1] },
      { ...BROWN, name: '硫化水素の雲', bars: [2000, 4000], relief: [3600, 3400, 6400, 700], stretch: 2.4, paint: [0.3, 0.6, 0.66, 1], low: [0.66, 0.72, 0.78], high: [1.14, 1.12, 1.1] },
    ],
  },
  {
    id: 'neptune', body: 'neptune', label: '海王星のメタンの白い雲', short: 'メタンの白い雲', centre: { lat: 38.7, lon: -32.4 },
    start: { km: 44, way: 235, tilt: -7 }, sun: { date: null, turn: 22 },
    decks: [
      { ...AMMONIA, name: 'メタンの氷の白い雲', bars: [195, 225], cover: [0.24, 0.24], thick: [2.2, 2.2], soft: 0.14, relief: [300, 500, 420, 70], scale: [430, 118, 23, 5.3], stretch: 6, paint: [0.95, 0.97, 1, 1], low: [0.95, 0.96, 0.98], high: [1.05, 1.05, 1.05] },
      { ...AMMONIA, name: 'もやの層', bars: [1000, 1400], thick: [6, 6], relief: [2800, 2000, 1200, 90], scale: [890, 173, 53, 9.7], stretch: 3.6, low: [0.8, 0.9, 1], high: [0.97, 1.03, 1.12] },
      { ...BROWN, name: '硫化水素の雲', bars: [3000, 6000], relief: [3600, 3400, 6400, 700], stretch: 2.4, paint: [0.22, 0.5, 0.7, 1], low: [0.64, 0.7, 0.76], high: [1.14, 1.12, 1.1] },
    ],
  },
];
