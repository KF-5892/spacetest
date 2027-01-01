// ============================================================
// BGMの譜面(FR-50)。このアプリのために書いた曲で、音は music.ts がその場で合成する
//  - ツアーは1曲として続いて聞こえるよう、和音の長さを場面の長さに合わせてある。
//    地球のニ長調 → 月のロ短調 → ワープのホ長調 → 火星の嬰ハ短調 → 峡谷のイ長調 → 帰路のニ長調
//  - 自由飛行では、いる場所の曲を繰り返す
// ============================================================

export interface Mood {
  beat: number;       // 1拍の長さ(秒)
  hold: number;       // 1つの和音を鳴らす拍数
  chords: string[];   // 順に繰り返す和音。最初の音は低音
  pad: number;        // 和音の大きさ
  bright: number;     // 和音の明るさ。これより高い成分を抑える(Hz)
  bass: number;
  pluck?: { steps: number; level: number };  // 和音の音を1つずつはじく。steps は1拍に鳴らす数
  bell?: { chance: number; level: number };  // 高い鐘の音。chance は1拍ごとに鳴る見込み
  tune?: Tune;
  drum?: { steps: string; level: number };   // 半拍ずつの並び。X 強く、x 弱く、- 軽く、. 休み
}

export interface Tune {
  voice: 'lead' | 'bell';
  level: number;
  every: number;                       // 曲を何周するごとに1度入るか
  notes: [beat: number, length: number, pitch: string][];
}

// 峡谷の主題。1周(8つの和音、32拍)で歌い切る
const CANYON_TUNE: Tune['notes'] = [
  [0, 2, 'E4'], [2, 1, 'A4'], [3, 1, 'B4'],
  [4, 2, 'B4'], [6, 1, 'C#5'], [7, 1, 'B4'],
  [8, 2, 'A4'], [10, 2, 'C#5'],
  [12, 3, 'F#5'], [15, 1, 'E5'],
  [16, 2, 'E5'], [18, 1, 'C#5'], [19, 1, 'E5'],
  [20, 2, 'F#5'], [22, 2, 'A5'],
  [24, 1, 'B4'], [25, 1, 'E5'], [26, 2, 'F#5'],
  [28, 3, 'G#5'], [31, 1, 'E5'],
];

const CANYON_CHORDS = [
  'A1 E3 A3 C#4 E4 B4', 'G#1 E3 B3 E4 G#4 B4', 'F#1 E3 A3 C#4 E4 A4', 'D2 F#3 A3 C#4 E4 A4',
  'C#2 E3 A3 C#4 E4 A4', 'D2 F#3 A3 D4 E4 A4', 'E2 E3 A3 B3 E4 B4', 'E2 E3 G#3 B3 E4 B4',
];

const EARTH_CHORDS = [
  'D2 F#3 A3 D4 E4 A4', 'C#2 E3 A3 C#4 E4 B4', 'B1 F#3 A3 D4 F#4 C#5', 'G2 D3 B3 D4 F#4 A4',
  'F#2 D3 A3 D4 F#4 A4', 'G2 D3 B3 D4 F#4 B4', 'E2 G3 B3 D4 F#4 B4', 'A2 G3 B3 D4 E4 A4',
];

const MOON_CHORDS = ['B1 F#3 D4 F#4 C#5', 'G1 D3 B3 F#4 C#5', 'E2 G3 D4 F#4 B4', 'F#1 E3 A3 C#4 B4'];

// 街の旋律。1周(8つの和音、32拍)で歌い切る
const CITY_TUNE: Tune['notes'] = [
  [0, 2, 'C#5'], [2, 1, 'E5'], [3, 1, 'B4'],
  [4, 3, 'C#5'],
  [8, 2, 'A4'], [10, 1, 'C#5'], [11, 1, 'E5'],
  [12, 3, 'F#5'],
  [16, 2, 'E5'], [18, 1, 'C#5'], [19, 1, 'B4'],
  [20, 3, 'G#4'],
  [24, 2, 'A4'], [26, 1, 'B4'], [27, 1, 'C#5'],
  [28, 3, 'B4'],
];

// 巨大惑星の旋律。1周(4つの和音、32拍)で歌い切る
const GIANT_TUNE: Tune['notes'] = [
  [0, 3, 'B4'], [3, 1, 'D5'], [4, 4, 'F#5'],
  [8, 3, 'E5'], [11, 1, 'D5'], [12, 4, 'B4'],
  [16, 3, 'D5'], [19, 1, 'B4'], [20, 4, 'A4'],
  [24, 2, 'F#4'], [26, 2, 'A4'], [28, 4, 'E5'],
];

export const SCORE = {
  // ---- ロビー ----
  lobby: {
    beat: 1, hold: 8, chords: ['D2 A3 D4 E4 F#4 A4', 'B1 A3 D4 F#4 C#5', 'G2 B3 D4 F#4 A4', 'A2 G3 B3 D4 E4'],
    pad: 0.8, bright: 1400, bass: 0.6, bell: { chance: 0.35, level: 0.7 },
  },

  // ---- ツアー ----
  // 出発 0〜8秒
  depart: {
    beat: 1, hold: 4, chords: ['D2 A3 D4 E4 A4', 'D2 B3 D4 G4 A4'],
    pad: 0.8, bright: 1200, bass: 0.8, pluck: { steps: 2, level: 0.5 },
  },
  // 地球周回 8〜34秒
  earth: {
    beat: 0.8125, hold: 4, chords: EARTH_CHORDS,
    pad: 1, bright: 2000, bass: 0.9, pluck: { steps: 2, level: 0.8 }, bell: { chance: 0.18, level: 0.7 },
  },
  // 月フライバイ 34〜48秒
  moon: {
    beat: 1.75, hold: 4, chords: MOON_CHORDS,
    pad: 0.75, bright: 1000, bass: 0.7, bell: { chance: 0.75, level: 0.9 },
  },
  // ワープチャージ 48〜56秒
  charge: {
    beat: 0.5, hold: 8, chords: ['E2 B3 E4 F#4 B4', 'E2 B3 D4 E4 A4'],
    pad: 0.8, bright: 1500, bass: 0.9, pluck: { steps: 2, level: 0.7 }, drum: { steps: 'x...x...x...x...x.x.x.x.xxxxxxxx', level: 0.6 },
  },
  // ワープ航行 56〜64秒
  warp: {
    beat: 0.5, hold: 4, chords: ['E2 B3 E4 G#4 F#5', 'C#2 B3 E4 G#4 C#5', 'A1 C#4 E4 G#4 B4', 'B1 B3 D#4 F#4 C#5'],
    pad: 1.1, bright: 3900, bass: 1, pluck: { steps: 4, level: 0.8 }, drum: { steps: 'X-x-X-x-', level: 0.8 },
  },
  // 火星接近〜大気圏突入 64〜88秒
  mars: {
    beat: 1.5, hold: 4, chords: ['C#2 G#3 E4 G#4 D#5', 'A1 E3 C#4 G#4 D#5', 'F#1 E3 A3 C#4 G#4', 'G#1 D#3 F#3 C#4 G#4'],
    pad: 0.95, bright: 1300, bass: 1, bell: { chance: 0.4, level: 0.6 }, drum: { steps: 'x.......', level: 0.7 },
  },
  // 峡谷飛行〜上昇 88〜126秒。主題を2周する
  canyon: {
    beat: 0.59375, hold: 4, chords: CANYON_CHORDS,
    pad: 1, bright: 2600, bass: 1, pluck: { steps: 2, level: 0.75 }, tune: { voice: 'lead', level: 1, every: 1, notes: CANYON_TUNE },
    drum: { steps: 'X-.-x-.-', level: 0.75 },
  },
  // 軌道離脱〜帰投減速 126〜150秒
  homeward: {
    beat: 1, hold: 4,
    chords: ['D2 F#3 A3 D4 E4 A4', 'C#2 E3 A3 C#4 E4 A4', 'B1 F#3 A3 D4 F#4 C#5', 'G1 D3 B3 D4 F#4 A4', 'A1 E3 G3 B3 D4 A4', 'D2 A3 D4 F#4 A4 E5'],
    pad: 1, bright: 1600, bass: 0.9, pluck: { steps: 1, level: 0.6 },
    tune: {
      voice: 'bell', level: 1, every: 1,
      notes: [[0, 2, 'F#5'], [2, 2, 'A5'], [4, 2, 'E5'], [6, 2, 'C#5'], [8, 2, 'D5'], [10, 2, 'F#5'], [12, 2, 'B4'], [14, 2, 'D5'], [16, 2, 'E5'], [18, 2, 'D5'], [20, 2, 'D5'], [22, 2, 'A5']],
    },
  },

  // ---- 自由飛行 ----
  space: {
    beat: 1, hold: 8, chords: EARTH_CHORDS,
    pad: 0.85, bright: 1400, bass: 0.7, pluck: { steps: 1, level: 0.5 }, bell: { chance: 0.2, level: 0.7 },
  },
  moonland: {
    beat: 1.75, hold: 4, chords: MOON_CHORDS,
    pad: 0.75, bright: 1000, bass: 0.7, bell: { chance: 0.6, level: 0.9 },
  },
  marsland: {
    beat: 0.66, hold: 8, chords: CANYON_CHORDS,
    pad: 0.85, bright: 1800, bass: 0.8, pluck: { steps: 1, level: 0.7 }, bell: { chance: 0.08, level: 0.6 },
    tune: { voice: 'lead', level: 0.7, every: 2, notes: CANYON_TUNE.map(([beat, length, pitch]) => [beat * 2, length * 2, pitch]) },
  },
  // 木星から海王星までの、果ての見えない雲の間
  giant: {
    beat: 1.1, hold: 8, chords: ['E2 B3 D4 F#4 G4 B4', 'C2 G3 D4 E4 G4 B4', 'G1 D3 B3 D4 F#4 A4', 'D2 A3 D4 E4 F#4 A4'],
    pad: 0.95, bright: 1400, bass: 1, pluck: { steps: 1, level: 0.4 }, bell: { chance: 0.12, level: 0.6 },
    tune: { voice: 'lead', level: 0.6, every: 2, notes: GIANT_TUNE },
  },
  sea: {
    beat: 0.75, hold: 8, chords: ['F2 A3 C4 E4 G4', 'C2 G3 C4 D4 E4 G4', 'D2 F3 A3 C4 E4', 'A#1 F3 A3 D4 F4 C5'],
    pad: 0.85, bright: 2100, bass: 0.7, pluck: { steps: 2, level: 0.7 }, bell: { chance: 0.15, level: 0.7 },
  },
  city: {
    beat: 0.62, hold: 4,
    chords: ['A1 E3 G#3 C#4 E4 B4', 'F#1 E3 A3 C#4 E4 G#4', 'D2 F#3 A3 C#4 E4 A4', 'E2 D3 F#3 A3 B3 E4', 'A1 E3 G#3 B3 C#4 E4', 'C#2 E3 G#3 B3 E4 G#4', 'D2 F#3 A3 C#4 F#4 A4', 'B1 F#3 A3 D4 E4 A4'],
    pad: 0.8, bright: 2300, bass: 0.8, pluck: { steps: 2, level: 0.65 }, bell: { chance: 0.1, level: 0.6 },
    tune: { voice: 'lead', level: 0.55, every: 2, notes: CITY_TUNE }, drum: { steps: 'x.-.x.-.x.-.x.--', level: 0.4 },
  },
  deep: {
    beat: 1.5, hold: 8, chords: ['D2 A3 C4 F4 E5', 'A#1 F3 D4 A4 E5', 'G1 D3 A#3 F4 A4', 'A1 E3 C4 G4 D5'],
    pad: 0.95, bright: 1000, bass: 0.9, bell: { chance: 0.45, level: 0.8 },
  },
} satisfies Record<string, Mood>;

export type MoodName = keyof typeof SCORE;
