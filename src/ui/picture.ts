import type { Legend } from '../world/charted';
import { drawSection, font, INK, sectionNote, stretchOf } from './section';
import type { Section } from './section';
import { number } from './words';

// 保存する画像(FR-75)。景色に、縮尺と北の向きを重ね、下の帯に、場所・凡例・断面・出典を書く

export interface Shot {
  scene: HTMLCanvasElement; // 描いた景色
  wide: number;             // 画面での大きさ(CSSピクセル)
  tall: number;
  overlay(c: CanvasRenderingContext2D): void; // 地名や、測った線。画面と同じ位置に描く
  // 画像の中央での、1km(空では1度)の長さ(px)とその書き方、北の向き(真上から右へ回る角度、ラジアン)
  scale: { per: number; text(long: number): string; north: number } | null;
  title: string;
  lines: readonly string[];
  legend: Legend | null;
  keys: readonly (readonly [name: string, color: string])[]; // 色と、その意味
  section: Section | null;
  sea: boolean;             // 標高0が海面か
  credit: string;
}

const PAD = 16;
const PLOT = 116; // 断面図の高さ
const BAR = 330;  // 凡例の帯の、いちばん長い幅
const KEY = 18;   // 色の意味の、行の間隔

// most(px)に収まる、切りのよい長さ。per は、長さ1あたりのpx
export function rule(per: number, most: number): { long: number; px: number } {
  const step = 10 ** Math.floor(Math.log10(most / per));
  const long = [5, 2, 1].map((n) => n * step).find((n) => n * per <= most)!;
  return { long, px: long * per };
}

// 幅に収まるように、行を分ける。数字と英字の続きは途中で切らず、始めのかっこも離さない
function wrap(c: CanvasRenderingContext2D, text: string, wide: number): string[] {
  const out = [''];
  for (const word of text.match(/[(「]?[\w.,:/#?&=%°~−\-]+|./gu) ?? []) {
    const last = out[out.length - 1];
    if (last && c.measureText(last + word).width > wide && !/^[、。)」\s]$/.test(word)) out.push(word.trimStart());
    else out[out.length - 1] = last + word;
  }
  return out;
}

function drawScale(c: CanvasRenderingContext2D, per: number, text: (long: number) => string, x: number, y: number): void {
  const { long, px } = rule(per, 130);
  c.fillStyle = 'rgba(2, 5, 12, 0.62)';
  c.beginPath();
  c.roundRect(x - 8, y - 22, px + 16, 30, 6);
  c.fill();
  c.strokeStyle = c.fillStyle = '#ffffff';
  c.lineWidth = 1.5;
  c.beginPath();
  c.moveTo(x, y - 4);
  c.lineTo(x, y);
  c.lineTo(x + px, y);
  c.lineTo(x + px, y - 4);
  c.stroke();
  c.font = font(11, 700);
  c.textAlign = 'center';
  c.fillText(text(long), x + px / 2, y - 7);
}

function drawNorth(c: CanvasRenderingContext2D, turn: number, x: number, y: number): void {
  c.save();
  c.translate(x, y);
  c.fillStyle = 'rgba(2, 5, 12, 0.62)';
  c.beginPath();
  c.arc(0, 0, 21, 0, 2 * Math.PI);
  c.fill();
  c.rotate(turn);
  c.fillStyle = '#ffffff';
  c.beginPath();
  c.moveTo(0, -5);
  c.lineTo(5.5, 14);
  c.lineTo(0, 10);
  c.lineTo(-5.5, 14);
  c.fill();
  c.translate(0, -12);
  c.rotate(-turn);
  c.font = font(11, 700);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('N', 0, 0);
  c.restore();
}

function drawLegend(c: CanvasRenderingContext2D, { low, high, unit, colors, ticks, note }: Legend, y: number, wide: number): void {
  const at = (value: number) => PAD + (wide * (value - low)) / (high - low);
  const fade = c.createLinearGradient(PAD, 0, PAD + wide, 0);
  for (const [value, color] of colors) fade.addColorStop(Math.min(1, Math.max(0, (value - low) / (high - low))), color);
  c.fillStyle = fade;
  c.fillRect(PAD, y, wide, 8);
  c.fillStyle = INK.text;
  c.font = font(10);
  const digits = Math.max(...ticks.map((tick) => (String(tick).split('.')[1] ?? '').length));
  ticks.forEach((tick, i) => {
    c.textAlign = 'center';
    c.fillText(number(tick, digits) + (i === ticks.length - 1 ? (unit === '°' ? unit : ` ${unit}`) : ''), at(tick), y + 20);
  });
  if (!note) return;
  c.textAlign = 'left';
  c.fillText(note, PAD + wide + 22, y + 8);
}

// 色の意味を並べる。戻り値は、使った行の数。draw が false なら、数えるだけ
function drawKeys(c: CanvasRenderingContext2D, keys: Shot['keys'], top: number, across: number, draw: boolean): number {
  c.font = font(11);
  c.textAlign = 'left';
  let [x, row] = [PAD, 0];
  for (const [name, color] of keys) {
    const wide = c.measureText(name).width;
    if (x > PAD && x + 16 + wide > across - PAD) [x, row] = [PAD, row + 1];
    if (draw) {
      c.fillStyle = color;
      c.fillRect(x, top + row * KEY, 11, 11);
      c.fillStyle = INK.text;
      c.fillText(name, x + 16, top + row * KEY + 9.5);
    }
    x += 16 + wide + 16;
  }
  return keys.length ? row + 1 : 0;
}

export function compose(shot: Shot): HTMLCanvasElement {
  const { scene, wide, tall } = shot;
  const ratio = scene.width / wide;
  const size = Math.min(1.8, Math.max(1, wide / 1100)); // 大きな画面で撮ったときは、文字も大きくする
  const across = wide / size;
  const out = document.createElement('canvas');
  const c = out.getContext('2d')!;

  const plot = [PAD - 8, 0, Math.min(760, across - 2 * PAD + 16), PLOT] as const;
  // 帯の高さを決めてから、画像の大きさを決める
  type Row = readonly [text: string, size: number, weight: number, color: string, step: number];
  const rows: Row[] = [];
  const write = (text: string, height: number, weight: number, color: string, step: number) => {
    c.font = font(height, weight);
    for (const line of wrap(c, text, across - 2 * PAD)) rows.push([line, height, weight, color, step]);
  };
  write(shot.title, 16, 700, INK.strong, 23);
  for (const line of shot.lines) write(line, 12, 400, '#cfe2ff', 18);
  const head = rows.length;
  if (shot.section) write(sectionNote(shot.section, stretchOf(shot.section, plot)), 11, 400, '#a9bddd', 18);
  write(shot.credit, 10, 400, '#8fa3c7', 15);
  const keys = drawKeys(c, shot.keys, 0, across, false) * KEY;
  const middle = (shot.legend ? 34 : 0) + keys + (shot.section ? PLOT + 8 : 0);
  const band = 10 + rows.reduce((sum, [, , , , step]) => sum + step, 0) + middle + 10;

  out.width = scene.width;
  out.height = scene.height + Math.round(band * size * ratio);
  c.drawImage(scene, 0, 0);
  c.scale(ratio, ratio);
  shot.overlay(c);

  c.scale(size, size);
  c.textBaseline = 'alphabetic';
  const foot = tall / size;
  if (shot.scale) {
    const { per, text, north } = shot.scale;
    drawNorth(c, north, PAD + 21, foot - 66);
    drawScale(c, per / size, text, PAD + 8, foot - 20);
  }
  c.fillStyle = '#040a16';
  c.fillRect(0, foot, across, band + 1);
  let y = foot + 10;
  rows.forEach(([text, height, weight, color, step], i) => {
    if (i === head) {
      if (shot.legend) drawLegend(c, shot.legend, y + 6, Math.min(BAR, across - 2 * PAD - 24));
      y += shot.legend ? 34 : 0;
      drawKeys(c, shot.keys, y + 4, across, true);
      y += keys;
      if (shot.section) drawSection(c, shot.section, [plot[0], y, plot[2], PLOT], null, shot.sea);
      y += shot.section ? PLOT + 8 : 0;
    }
    c.font = font(height, weight);
    c.fillStyle = color;
    c.textAlign = 'left';
    y += step;
    c.fillText(text, PAD, y - 0.32 * step);
  });
  return out;
}
