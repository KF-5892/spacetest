import type { Spot } from '../charted';

// 実際の地形に降りられる場所。写真と標高のデータは tools/planets/sites.py が作り、public/planets/sites/ に置く。
// 見どころの緯度と経度は、国際天文学連合の地名集と、着陸機の写っている写真による(docs/06_planets.md)

export type SiteBody = 'mercury' | 'venus' | 'moon' | 'mars';

export interface SitePlace {
  id: string; // データの置き場所の名前でもある
  body: SiteBody;
  label: string;
  short: string; // 降りる場所の一覧に出す、短い名前
  centre: Spot;  // データの中心
  start: { at: [x: number, up: number, z: number]; look: [x: number, up: number, z: number] }; // 降りた直後の位置と、見る所。中心から東へ x、南へ z で、up は地面からの高さ(m)
  look: string;  // 写真の地図の呼び名
  source: readonly [photo: number, height: number]; // 元のデータの細かさ(m)。いちばん細かい写真の1画素と、標高の点の間隔
  sights: Sight[];
}

export interface Sight {
  name: string;
  at: [lat: number, lon: number];
  from: [dx: number, up: number, dz: number]; // そこから見渡せる場所。at からの隔たりと、地面からの高さ(m)
}

const PHOTO = '写真';

export const SITE_PLACES: readonly SitePlace[] = [
  {
    id: 'jezero', body: 'mars', label: 'ジェゼロ・クレーター', short: 'ジェゼロ', centre: { lat: 18.465, lon: 77.42 }, look: PHOTO, source: [0.25, 1],
    start: { at: [3600, 900, 900], look: [-2000, 0, -1000] },
    sights: [
      { name: 'パーシビアランスの着陸地点', at: [18.4447, 77.4508], from: [520, 190, 330] },
      { name: 'ベルバ・クレーター', at: [18.48, 77.38], from: [1100, 520, 700] },
      { name: 'ネレトバ谷', at: [18.545, 77.27], from: [2800, 1100, 1500] },
      { name: 'ジェゼロ山', at: [18.17, 78.225], from: [-26000, 2600, -13000] },
      { name: 'プリバ谷', at: [18.67, 78.35], from: [-13000, 6500, 9000] },
    ],
  },
  {
    id: 'gale', body: 'mars', label: 'ゲール・クレーター', short: 'ゲール', centre: { lat: -4.70, lon: 137.40 }, look: PHOTO, source: [0.25, 1],
    start: { at: [-1500, 1200, -12500], look: [3000, 0, 2500] },
    sights: [
      { name: 'キュリオシティの着陸地点', at: [-4.5895, 137.4417], from: [-700, 150, -1100] },
      { name: 'シャープ山', at: [-5.0834, 137.8453], from: [-17000, 5200, -21000] },
      { name: 'ゲディズ谷', at: [-4.80, 137.41], from: [-2600, 1100, -3600] },
      { name: 'ピース谷', at: [-4.2057, 137.2273], from: [9000, 3800, 9000] },
    ],
  },
  {
    id: 'coprates', body: 'mars', label: 'コプラテス谷', short: 'コプラテス谷', centre: { lat: -13.50, lon: -62.95 }, look: PHOTO, source: [6, 20],
    start: { at: [-26000, 5200, -2000], look: [9000, 0, -36000] },
    sights: [
      { name: '谷の北の崖', at: [-12.2, -62.75], from: [16000, 5200, 44000] },
      { name: '谷底', at: [-12.9732, -62.7093], from: [-15000, 3400, 9000] },
      { name: 'コプラテス連山', at: [-13.4391, -63.33], from: [-19000, 6500, -17000] },
      { name: 'コプラテス・カテナ', at: [-15.0, -62.09], from: [-38000, 13000, -30000] },
    ],
  },
  {
    id: 'olympus', body: 'mars', label: 'オリンポス山', short: 'オリンポス山', centre: { lat: 17.85, lon: -133.38 }, look: PHOTO, source: [6, 20],
    start: { at: [-2000, 2200, -6000], look: [-18000, -600, 4000] },
    sights: [
      { name: '山頂の火口', at: [18.2, -133.22], from: [-24000, 8000, 27000] },
      { name: '火星でいちばん高い所', at: [17.3518, -133.4358], from: [9000, 3400, 9000] },
      { name: 'パンボチェ・クレーター', at: [17.28, -133.4], from: [7000, 4600, 11000] },
      { name: 'カルゾク・クレーター', at: [18.4, -131.74], from: [-15000, 7000, 12000] },
    ],
  },
  {
    id: 'apollo17', body: 'moon', label: 'タウルス・リットロウ谷', short: 'アポロ17号', centre: { lat: 20.17, lon: 30.75 }, look: PHOTO, source: [0.5, 1.5],
    start: { at: [9500, 1300, 6500], look: [-3500, 0, -1800] },
    sights: [
      { name: 'アポロ17号の着陸地点', at: [20.19096, 30.7717], from: [55, 75, 75] },
      { name: 'ショーティ・クレーター', at: [20.2172, 30.6254], from: [420, 190, 420] },
      { name: '南の山塊', at: [19.9087, 30.3545], from: [11000, 3000, -7000] },
      { name: '北の山塊', at: [20.5364, 30.7186], from: [2500, 2600, 12500] },
      { name: 'リー・リンカーン断崖', at: [20.215, 30.585], from: [2900, 900, 1500] },
    ],
  },
  {
    id: 'hadley', body: 'moon', label: 'ハドレー谷', short: 'アポロ15号', centre: { lat: 26.05, lon: 3.58 }, look: PHOTO, source: [10, 30],
    start: { at: [-5500, 1600, -9500], look: [1500, 0, -500] },
    sights: [
      { name: 'アポロ15号の着陸地点', at: [26.13239, 3.6333], from: [900, 300, -760] },
      { name: 'ハドレー谷の溝', at: [26.095, 3.555], from: [2100, 750, -1700] },
      { name: 'ハドレー山', at: [26.69, 4.12], from: [-16000, 4200, 9000] },
      { name: 'ハドレー・デルタ山', at: [25.723, 3.7065], from: [-5500, 4000, -13000] },
    ],
  },
  {
    id: 'tycho', body: 'moon', label: 'ティコ・クレーター', short: 'ティコ', centre: { lat: -43.30, lon: -11.22 }, look: PHOTO, source: [10, 30],
    start: { at: [15500, 4200, 19000], look: [-1500, 1200, 0] },
    sights: [
      { name: 'ティコの中央丘', at: [-43.3421, -11.3551], from: [7500, 2300, 7000] },
      { name: '溶けた岩の床', at: [-42.93, -10.93], from: [5000, 1900, -6000] },
      { name: 'ティコの北の縁', at: [-41.88, -11.3], from: [7000, 5500, 26000] },
      { name: 'サーベイヤー7号の着陸地点', at: [-40.9811, -11.5127], from: [2500, 1700, -2800] },
    ],
  },
  {
    id: 'shackleton', body: 'moon', label: '月の南極', short: '南極', centre: { lat: -89.80, lon: 129.0 }, look: '計算した陰影', source: [5, 5],
    start: { at: [13500, 4200, 15000], look: [-1000, -2500, -1500] },
    sights: [
      { name: '月の南極点', at: [-90, 0], from: [3400, 1300, 2600] },
      { name: 'シャクルトン・クレーター', at: [-89.67, 129.78], from: [17000, 7500, 11000] },
      { name: '日のよく当たる尾根', at: [-89.4394, -137.5289], from: [-5200, 2300, 6500] },
      { name: 'シューメーカー・クレーター', at: [-88.14, 45.91], from: [30000, 17000, 24000] },
    ],
  },
  {
    id: 'caloris', body: 'mercury', label: 'カロリス盆地', short: 'カロリス盆地', centre: { lat: 30.5, lon: 163.2 }, look: PHOTO, source: [250, 665],
    start: { at: [-95000, 60000, 125000], look: [0, 0, 0] },
    sights: [
      { name: 'パンテオン溝', at: [30.19, 162.83], from: [90000, 70000, 110000] },
      { name: 'アポロドロス・クレーター', at: [30.54, 163.28], from: [-33000, 26000, 45000] },
      { name: 'アジェ・クレーター', at: [25.57, 166.38], from: [-90000, 65000, 110000] },
      { name: '縁より高い床', at: [39.9, 155.1], from: [120000, 60000, 130000] },
    ],
  },
  {
    id: 'rachmaninoff', body: 'mercury', label: 'ラフマニノフ盆地', short: 'ラフマニノフ盆地', centre: { lat: 27.6, lon: 57.4 }, look: PHOTO, source: [166, 665],
    start: { at: [150000, 85000, 170000], look: [0, 0, -10000] },
    sights: [
      { name: '水星でいちばん低い所', at: [27.6113, 57.0333], from: [45000, 32000, 45000] },
      { name: 'ラフマニノフの内側の環', at: [28.55, 57.9], from: [60000, 38000, 60000] },
      { name: '水星で最大の噴火の跡', at: [35.88, 64.01], from: [-60000, 55000, 90000] },
    ],
  },
  {
    id: 'enterprise', body: 'mercury', label: 'エンタープライズ断崖', short: 'エンタープライズ断崖', centre: { lat: -37.4, lon: 73.0 }, look: PHOTO, source: [166, 665],
    start: { at: [20000, 9000, 45000], look: [-70000, 1200, 13000] },
    sights: [
      { name: '崖の縁', at: [-37.68, 72.61], from: [22000, 7000, 30000] },
      { name: 'レンブラント盆地', at: [-32.89, 87.87], from: [-260000, 130000, 170000] },
      { name: 'カーシュ・クレーター', at: [-35.49, 78.85], from: [-45000, 38000, 62000] },
    ],
  },
  {
    id: 'maxwell', body: 'venus', label: 'マクスウェル山脈', short: 'マクスウェル山脈', centre: { lat: 65.2, lon: 3.3 }, look: 'レーダー', source: [75, 4641],
    start: { at: [-190000, 12000, 110000], look: [-100000, 0, 50000] },
    sights: [
      { name: '金星でいちばん高い所', at: [64.7284, 0.7597], from: [-60000, 15000, 60000] },
      { name: 'クレオパトラ・クレーター', at: [65.8, 7.1], from: [60000, 24000, 95000] },
      { name: 'ラクシュミ高原', at: [66.0, -6.0], from: [-70000, 26000, 110000] },
    ],
  },
  {
    id: 'maat', body: 'venus', label: 'マアト山', short: 'マアト山', centre: { lat: 0.6, lon: -165.4 }, look: 'レーダー', source: [75, 4641],
    start: { at: [60000, 12000, 90000], look: [0, 0, 0] },
    sights: [
      { name: 'マアト山の頂上', at: [0.6142, -165.471], from: [45000, 15000, 70000] },
      { name: 'ウヴァイシ・クレーター', at: [2.3, -161.7], from: [-50000, 26000, 75000] },
    ],
  },
];
