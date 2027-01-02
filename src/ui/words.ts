import type { Named } from '../sky/names';
import type { Spot } from '../world/charted';

// 数・長さ・場所の書き方

// 四捨五入して0になる値には、負の符号を付けない
const minus = (text: string) => text.replace('-', /[1-9]/.test(text) ? '−' : '');
export const number = (value: number, digits = 0): string => minus(value.toLocaleString('ja-JP', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
export const length = (km: number): string => (km < 1 ? `${number(1000 * km)} m` : `${number(km)} km`);
// 有効数字3桁
export function three(value: number): string {
  const short = Number(value.toPrecision(3));
  return number(short, short ? Math.max(0, 2 - Math.floor(Math.log10(Math.abs(short)))) : 0);
}
// 天体の中の、深さや中心からの距離。小さな天体では、細かい桁まで
export const within = (km: number, radius: number): string => `${number(km, radius < 100 ? 1 : 0)} km`;
export const pressure = (gpa: number): string => (gpa >= 1 ? `${three(gpa)} GPa` : gpa >= 1e-3 ? `${three(1e3 * gpa)} MPa` : `${three(1e6 * gpa)} kPa`);
export function atmospheres(gpa: number): string {
  const short = Number(((gpa * 1e9) / 101325).toPrecision(2));
  const [value, unit] = short >= 1e4 ? [short / 1e4, '万'] : [short, ''];
  return `約${number(value, value < 10 && value % 1 ? 1 : 0)}${unit}気圧`;
}
// 磁場の強さ(nT)と、向き。1 µT = 1,000 nT
export const strength = (nano: number, unit: 'nT' | 'µT'): string => `${unit === 'nT' ? number(nano) : three(nano / 1000)} ${unit}`;
export const dipText = (dip: number): string => `${dip < 0 ? '上' : '下'}へ${number(Math.abs(dip), 1)}°`;
export const turnText = (turn: number): string => `${turn < 0 ? '西' : '東'}へ${number(Math.abs(turn), 1)}°`;
// およその長さ。有効数字2桁
export const about = (metres: number): string => (metres < 995 ? `約${number(metres < 100 ? Math.max(1, metres) : 10 * Math.round(metres / 10))} m` : `約${number(metres / 1000, metres < 9950 ? 1 : 0)} km`);

// 測った長さ。fine なら、短いほど細かい桁まで
export function span(km: number, fine: boolean): string {
  if (km < 1) return `${number(1000 * km, km < 0.01 ? 1 : 0)} m`;
  return `${number(km, !fine || km >= 1000 ? 0 : km >= 100 ? 1 : 2)} km`;
}

export const spotText = ({ lat, lon }: Spot, digits: number): string =>
  `${lat < 0 ? '南緯' : '北緯'} ${Math.abs(lat).toFixed(digits)}° ${lon < 0 ? '西経' : '東経'} ${Math.abs(lon).toFixed(digits)}°`;

// 地名と、その大きさ
export function titleOf({ place, around, near }: Named): string {
  const { size } = place;
  const long = size >= 1 ? `${number(size)} km` : size >= 0.01 ? `${Math.round(1000 * size)} m` : '';
  if (around) return `${around.title} (${place.title}${near ? ' 付近' : long && ` ${long}`})`;
  const name = `${place.title}${place.type && !place.title.includes(place.type) && !(place.famous && place.type.startsWith('(')) ? ` ${place.type}` : ''}`;
  return near ? `${name}${long ? `(${long})` : ' '}付近` : `${name}${long && ` ${long}`}`;
}
