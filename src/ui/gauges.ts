// 計器盤の気温計・気圧計と、空気の成分(FR-34)

import { ATMOSPHERE, GASES } from '../atmosphere';
import type { Gas, Outside, Zone } from '../atmosphere';

const NAMES: Record<Zone, readonly [thermometer: string, barometer: string]> = {
  space: ['船体', '気圧'],
  earth: ['気温', '気圧'],
  sea: ['水温', '水圧'],
  moon: ['地面', '気圧'],
  mars: ['気温', '気圧'],
  mercury: ['地面', '気圧'],
  venus: ['気温', '気圧'],
  jupiter: ['気温', '気圧'],
  saturn: ['気温', '気圧'],
  uranus: ['気温', '気圧'],
  neptune: ['気温', '気圧'],
};
const NO_GAS: Partial<Record<Zone, string>> = { space: '空気はほとんどない', moon: '空気はほとんどない', mercury: '空気はほとんどない', sea: '海水 ┆ 塩分 約3.5%' };

const COLDEST = -230; // 気温計の目盛りの両端(℃)。外れるときは、端で止める
const HOTTEST = 150;
const FIERCE = 500;   // 熱い所での、目盛りの上の端。目盛りの線の間隔も変わる(style.css)
const SETTLE = 4;     // 針の動きの速さ。大きいほど、早く落ち着く

export function degrees(celsius: number): string {
  return celsius.toFixed(Math.abs(celsius) < 99.95 ? 1 : 0).replace('-', '−');
}

function pressure(hpa: number): string {
  return hpa >= 0.005 ? hpa.toFixed(hpa >= 99.95 ? 0 : hpa >= 9.995 ? 1 : 2) : 'ほぼ0';
}

// 気圧の目盛り上の位置(0..1)。0.1 hPaから16万hPaまでを、桁数で割り振る。目盛りの名前の位置は style.css にある
function level(log: number): number {
  return Math.min(1, Math.max(0, (log + 1) / 6.2));
}

// 成分の割合を、幅の比で表す帯。見えないほど少ない成分は省く
export function gasBar(gases: readonly Gas[]): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'gas-bar';
  for (const { percent, color } of gases.filter((gas) => gas.percent > 0.1)) {
    const part = document.createElement('i');
    part.style.cssText = `flex: ${percent}; background: ${color}`;
    bar.append(part);
  }
  return bar;
}

export function gasName({ name, percent, color }: Gas, digits?: number): HTMLElement {
  const item = document.createElement('span');
  item.className = 'gas';
  item.style.setProperty('--gas', color);
  item.append(name, `\u00a0${digits === undefined ? percent : Number(percent.toFixed(digits))}%`);
  return item;
}

// 計器1つ。文字は、変わったときだけ書き換える
class Gauge {
  private readonly node: HTMLElement;
  private readonly parts: Record<'label' | 'value' | 'unit' | 'when', Element | null>;

  constructor(id: string, press: () => void) {
    const node = document.getElementById(id)!;
    this.node = node;
    this.parts = {
      label: node.querySelector('.gauge-label'),
      value: node.querySelector('b'),
      unit: node.querySelector('small'),
      when: node.querySelector('.gauge-sub'),
    };
    node.addEventListener('click', () => { node.blur(); press(); });
  }

  write(part: keyof Gauge['parts'], text: string): void {
    const node = this.parts[part]!;
    if (node.textContent !== text) node.textContent = text;
  }

  mark(name: string, on: boolean): void {
    this.node.classList.toggle(name, on);
  }

  // 目盛りの上の位置(0..1)
  point(at: number): void {
    const percent = `${(100 * at).toFixed(1)}%`;
    if (this.node.style.getPropertyValue('--at') !== percent) this.node.style.setProperty('--at', percent);
  }
}

export class Gauges {
  private readonly thermometer: Gauge;
  private readonly barometer: Gauge;
  private readonly gases = document.getElementById('gases')!;
  private zone: Zone | null = null;
  private celsius = 0;
  private hot = false; // 熱い所の目盛りを使っているか
  private log = 0; // 気圧の桁数

  constructor(press: () => void) {
    this.thermometer = new Gauge('thermometer', press);
    this.barometer = new Gauge('barometer', press);
  }

  show({ zone, celsius, hpa, when }: Outside, dt: number): void {
    const { thermometer, barometer } = this;
    const ease = zone === this.zone ? 1 - Math.exp(-SETTLE * dt) : 1; // 測る物が変わったら、途中の値を見せない
    this.celsius += (celsius - this.celsius) * ease;
    this.log += (Math.log10(Math.max(hpa, 1e-4)) - this.log) * ease;
    if (zone !== this.zone) this.enter(zone);

    const now = 10 ** this.log;
    thermometer.write('value', degrees(this.celsius));
    thermometer.write('when', when);
    this.hot = celsius > (this.hot ? HOTTEST - 20 : HOTTEST);
    thermometer.mark('hot', this.hot);
    thermometer.point(Math.min(1, Math.max(0, (this.celsius - COLDEST) / ((this.hot ? FIERCE : HOTTEST) - COLDEST))));
    barometer.write('value', zone === 'sea' ? (now / ATMOSPHERE).toFixed(1) : pressure(now));
    barometer.point(level(this.log));
  }

  private enter(zone: Zone): void {
    this.zone = zone;
    const [temperature, load] = NAMES[zone];
    this.thermometer.write('label', temperature);
    this.barometer.write('label', load);
    this.barometer.write('unit', zone === 'sea' ? '気圧' : 'hPa');
    const gases = GASES[zone]?.slice(0, 3);
    this.gases.replaceChildren(...(gases ? [gasBar(gases), ...gases.map((gas) => gasName(gas, 1))] : [NO_GAS[zone]!]));
  }
}
