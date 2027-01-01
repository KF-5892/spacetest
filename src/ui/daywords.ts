import type { Grain } from '../sky/seasontables';
import { number } from './words';

// 季節と日の当たり方(FR-83)の、日付・時間・時刻の書き方

export function dayText(date: number): string {
  const at = new Date(date);
  return `${at.getUTCFullYear()}年${at.getUTCMonth() + 1}月${at.getUTCDate()}日`;
}
export const slashed = (date: number): string => dayText(date).replace(/[年月]/g, '/').slice(0, -1);

// 季節を表す角度(Ls)
export const lsText = (turn: number): string => `${number((Math.round(10 * turn) % 3600) / 10, 1)}°`;

// 長さ。3日までは時間と分で、それより長ければ、地球の日数で
export function lengthText(hours: number): string {
  if (hours >= 72) return `${number(hours / 24, hours < 2400 ? 1 : 0)}日`;
  const minutes = Math.round(60 * hours);
  return `${minutes < 60 ? '' : `${Math.floor(minutes / 60)}時間`}${minutes % 60}分`;
}

// 1年や、1つの季節の長さ(日)。長ければ、地球の年数で
export const cycleText = (days: number): string => (days < 1000 ? `${number(days)}日` : `${number(days / 365.25, 1)}年`);

// 軸の傾き。90度より大きければ、自転は逆向き
export const tiltText = (tilt: number): string => `${number(tilt, tilt < 1 ? 2 : 1)}°${tilt > 90 ? '(自転は逆向き)' : ''}`;

// 確かさに合わせた、日付
export const whenText = (date: number, grain: Grain): string => (grain === 'day' ? dayText(date) : grain === 'month' ? dayText(date).replace(/月.*/, '月') : `${new Date(date).getUTCFullYear()}年ごろ`);

// 時刻。1日を24に分けて、太陽がいちばん高いときを12時とする
export function hourText(hour: number): string {
  const minutes = Math.round(60 * hour);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

// 0から most までを3〜5つに分ける、切りのよい目盛り。high は、most を2桁に切り上げた値
export function ticksOf(most: number): { high: number; ticks: number[] } {
  const round = (value: number) => Number(value.toPrecision(3));
  const unit = 10 ** (Math.floor(Math.log10(most)) - 1);
  const high = round(Math.ceil(most / unit - 1e-9) * unit);
  const step = [2, 2.5, 5, 10, 20, 25].map((n) => n * unit).find((n) => high / n < 6)!;
  return { high, ticks: Array.from({ length: Math.floor(high / step + 1e-9) + 1 }, (_, i) => round(i * step)) };
}
