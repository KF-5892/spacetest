import type { Climate } from '../../atmosphere';
import type { CityName } from './palette';

// 降りられる街。座標は、中心に接する平面の上で x=東、z=南(m)。中心は tools/earth/places.py と同じ

export interface Sight { // 見どころ
  name: string;
  at: [number, number, number];   // x, 地面からの高さ, z
  from: [number, number, number]; // そこから見渡せる場所。at からの隔たりと、地面からの高さ
}

export interface CityPlace {
  name: CityName;
  label: string;
  lat: number;
  lon: number;
  sun: [number, number];        // 太陽の方位(北から時計回り)と高さ(度)
  sunlight: [number, number, number];
  murk: [number, number, number]; // 川や海の、水そのものの色
  climate: Climate;             // 9月の平年値。太陽の向きに合う時刻のもの
  start: { at: [number, number, number]; look: [number, number, number] }; // 降りた直後の位置。高さは地面から
  cruise: number;               // 自動操縦で遠くへ向かうときの高さ
  screens?: [number, number, number]; // 広告の画面が集まる所。x, z, 広がり
  sights: Sight[];
}

export const CITY_PLACES: CityPlace[] = [
  {
    name: 'tokyo', label: '東京', lat: 35.6655, lon: 139.7555,
    sun: [128, 40], sunlight: [1.98, 1.84, 1.60], murk: [0.050, 0.090, 0.092],
    climate: { celsius: 23.3, hpa: 1013, when: '9月の朝' },
    start: { at: [100, 250, 405], look: [-1900, 130, 1120] },
    cruise: 380,
    screens: [-4977, 666, 170],
    sights: [
      { name: '東京タワー', at: [-911, 150, 766], from: [420, 190, -330] },
      { name: '東京スカイツリー', at: [4996, 330, -4944], from: [-760, 330, 560] },
      { name: '皇居と東京駅', at: [1052, 25, -1746], from: [-932, 165, -314] },
      { name: '渋谷', at: [-4985, 14, 690], from: [150, 120, -130] },
      { name: '西新宿', at: [-5774, 120, -2664], from: [620, 260, 420] },
      { name: 'レインボーブリッジ', at: [694, 70, 3210], from: [560, 150, -520] },
    ],
  },
  {
    name: 'newyork', label: 'ニューヨーク', lat: 40.7400, lon: -73.9900,
    sun: [222, 41], sunlight: [2.02, 1.84, 1.56], murk: [0.055, 0.086, 0.084],
    climate: { celsius: 24.6, hpa: 1013.25, when: '9月の昼すぎ' },
    start: { at: [-2500, 260, 5150], look: [-900, 170, 1200] },
    cruise: 470,
    screens: [380, -1990, 330],
    sights: [
      { name: '自由の女神', at: [-4609, 60, 5634], from: [150, 74, 190] },
      { name: 'ロウアー・マンハッタン', at: [-1850, 180, 3200], from: [-560, 330, 900] },
      { name: 'ブルックリン橋', at: [-536, 50, 3810], from: [420, 110, 330] },
      { name: 'エンパイア・ステート・ビル', at: [367, 280, -937], from: [-420, 330, 620] },
      { name: 'タイムズスクエア', at: [440, 40, -2160], from: [-110, 47, 280] },
      { name: 'セントラルパーク', at: [1700, 10, -3950], from: [-420, 330, 900] },
    ],
  },
  {
    name: 'paris', label: 'パリ', lat: 48.8620, lon: 2.3150,
    sun: [158, 44], sunlight: [1.95, 1.84, 1.63], murk: [0.070, 0.092, 0.062],
    climate: { celsius: 19.4, hpa: 1013.25, when: '9月の昼前' },
    start: { at: [-620, 150, 1050], look: [-1650, 120, 330] },
    cruise: 300,
    sights: [
      { name: 'エッフェル塔', at: [-1504, 130, 416], from: [330, 130, 330] },
      { name: '凱旋門', at: [-1464, 30, -1311], from: [260, 120, 190] },
      { name: 'ルーヴル宮', at: [1600, 15, 160], from: [-330, 150, 330] },
      { name: 'ノートルダム大聖堂', at: [2561, 35, 1005], from: [-190, 90, 150] },
      { name: 'モンマルトルの丘', at: [2061, 60, -2747], from: [-60, 110, 330] },
      { name: 'アンヴァリッド', at: [-181, 40, 778], from: [120, 130, -330] },
    ],
  },
];
