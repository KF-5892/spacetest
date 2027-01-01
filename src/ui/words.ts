import type { Spot } from '../world/charted';

// 数・長さ・場所の書き方

// 四捨五入して0になる値には、負の符号を付けない
const minus = (text: string) => text.replace('-', /[1-9]/.test(text) ? '−' : '');
export const number = (value: number, digits = 0): string => minus(value.toLocaleString('ja-JP', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
export const length = (km: number): string => (km < 1 ? `${number(1000 * km)} m` : `${number(km)} km`);
export const about = (metres: number): string => (metres < 1000 ? `約${number(Math.max(1, metres))} m` : `約${number(metres / 1000, metres < 9950 ? 1 : 0)} km`);

// 測った長さ。fine なら、短いほど細かい桁まで
export function span(km: number, fine: boolean): string {
  if (km < 1) return `${number(1000 * km, km < 0.01 ? 1 : 0)} m`;
  return `${number(km, !fine || km >= 1000 ? 0 : km >= 100 ? 1 : 2)} km`;
}

export const spotText = ({ lat, lon }: Spot, digits: number): string =>
  `${lat < 0 ? '南緯' : '北緯'} ${Math.abs(lat).toFixed(digits)}° ${lon < 0 ? '西経' : '東経'} ${Math.abs(lon).toFixed(digits)}°`;
