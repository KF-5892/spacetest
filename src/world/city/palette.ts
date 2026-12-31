import { FLATS, GLASS, HOUSE, MASONRY, MONUMENT, OFFICE, SHED, SHOP, STONE } from './unpack';

// 壁の色。地図に色が書かれていない建物は、街ごとによくある色から選ぶ
export type CityName = 'tokyo' | 'newyork' | 'paris';

const TOKYO: Record<number, string[]> = {
  [HOUSE]: ['e6e2d8', 'd6cfc0', 'cdc6b9', 'eeebe4', 'b7a690', '8d7d6e', 'd6cdc4', 'a5a098', 'c4af96', '6e655e', 'ddd6c8'],
  [SHOP]: ['d5d1c9', 'c0bab0', 'b3a899', 'e4e1db', '9a9288', 'a38470', '7b7876', 'cdc2b2', '8a5f4c'],
  [FLATS]: ['e5e1d9', 'd6cbbb', 'c7b29a', 'b59d87', 'edeae4', 'a68b79', 'c9c4bc', '8c796d', 'dcd3c6'],
  [OFFICE]: ['cdcfd0', 'b7babd', '9da2a6', 'd8d5cf', 'c3bcb1', '83898e', 'cbbca6', 'b09a86', 'e2ddd2', '94796a'],
  [GLASS]: ['7d93a1', '6b8594', '8da1ab', '5d7686', '97a7ac', '4d6474'],
  [SHED]: ['c8c8c4', 'b4b6b6', 'd6d4cd', '9fa5a8', 'c0b8a8'],
  [MONUMENT]: ['c9bfae', '9a8570', 'b4a48e', '7c5a48'],
};
const NEWYORK: Record<number, string[]> = {
  [HOUSE]: ['a48a75', 'c6bbad', '8c5d4b', 'd5cfc5', '7b665a', 'b4a591', 'e0dbd2', '93705d'],
  [SHOP]: ['b9ada0', '94573f', '7e4a3a', 'c9c0b2', '6f5a4e', 'a48570'],
  [FLATS]: ['b08d74', '8f5b46', 'cbbda8', 'a29384', 'd3cabd'],
  [OFFICE]: ['b9b3a9', '8f8b86', '6b6764', 'cfcac1', '55585b'],
  [GLASS]: ['5f7f92', '6f8fa2', '4b6675', '86a0ad', '3c515e', '789099', '58767f'],
  [MASONRY]: ['874d3b', '985c46', '774234', 'ad876a', 'c1af93', 'cfc2ab', 'a2846a', '6b483b', 'bcab95', '905846', 'b89b7e', 'd8cdb9'],
  [SHED]: ['b8b4ad', '9b6d59', 'c9c6c0', '8d8a86'],
  [MONUMENT]: ['c6bca9', 'a89a86', 'd4cbbb', '7f6b5c'],
};
const PARIS: Record<number, string[]> = {
  [HOUSE]: ['e0d3bd', 'd3c3a8', 'ece4d5', 'c4b092', 'dccbb0', 'f0eae0'],
  [SHOP]: ['ddd0b9', 'cfc0a5', 'e6ddcc', 'b9a88e', 'ccb997'],
  [FLATS]: ['e2dccf', 'cfc6b6', 'ece8de', 'b9ac98', 'd8ccb8', 'c2a78c'],
  [OFFICE]: ['cfcdc7', 'aab0b3', 'dedad1', '8f979b'],
  [GLASS]: ['6e8a99', '86a0ad', '557080', '98abb2', '465d6b'],
  [STONE]: ['dfd2b8', 'd8c8ab', 'e5dbc5', 'd0c0a1', 'e2d6be', 'cbb997', 'e9e0cd'],
  [SHED]: ['cfccc4', 'b5b7b6', 'dcd6c8', 'a7a199'],
  [MONUMENT]: ['dccfb4', 'd2c3a4', 'e4dac4'],
};
const CITIES = { tokyo: TOKYO, newyork: NEWYORK, paris: PARIS };

const parsed = new Map<string, number[]>();
function rgb(hex: string): number[] {
  let colour = parsed.get(hex);
  if (!colour) parsed.set(hex, (colour = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))));
  return colour;
}

export function wallColour(city: CityName, kind: number, luck: number): number[] {
  const list = CITIES[city][kind] ?? CITIES[city][SHOP];
  return rgb(list[Math.floor(luck * list.length)]);
}
