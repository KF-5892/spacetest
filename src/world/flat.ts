import { MARGIN, spotOn } from '../sky/patches';
import type { Area } from '../sky/patches';
import { COLUMNS, REACH, SIDE, fetchGrid, fileOf, idOf } from './fine';
import { mapUrl } from './mapped';

// ============================================================
// 好きな所の、平らな写真と高さの図を、惑星の上に重ねている細かい地図(fine.ts)から作る(FR-87)
//  - 写し方も仕上げも、用意した区画の写真(tools/planets/patches.py)と同じ。どこでも面積の比が変わらない図法で、上が北。
//    写真は、広い範囲の明るさのむらをならす。高さの図は、北西から光を当てた影に、高さの色(低い所は青、高い所は橙)を付ける
//  - 計算の合間に手を離して、画面を止めない
// ============================================================

// 区画1つの値。1辺 n 個の升目
interface Plate {
  n: number;
  step: number; // 値の刻み
  q: ArrayLike<number>;
}
type Read = (lat: number, lon: number) => number;

const rest = () => new Promise((done) => { setTimeout(done); });
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

async function fetchPhoto(at: Area['at'], id: number): Promise<Plate> {
  const reply = await fetch(mapUrl(`fine/${at}/photo/${fileOf(id)}.webp`));
  if (!reply.ok) throw new Error(`写真 ${fileOf(id)}: ${reply.status}`);
  const image = await createImageBitmap(await reply.blob(), { colorSpaceConversion: 'none' });
  const n = image.width;
  const pen = Object.assign(document.createElement('canvas'), { width: n, height: n }).getContext('2d', { willReadFrequently: true })!;
  pen.drawImage(image, 0, 0);
  image.close();
  const { data } = pen.getImageData(0, 0, n, n);
  const q = new Uint8Array(n * n);
  for (let i = 0; i < q.length; i++) q[i] = data[4 * i];
  return { n, step: 1, q };
}

// まわりの4つの升から求める。区画の端では、となりの区画の値を使う
function reader(plates: ReadonlyMap<number, Plate>): Read {
  return (lat, lon) => {
    const id = idOf({ lat, lon });
    const plate = plates.get(id);
    if (!plate) return 0;
    const { n, step, q } = plate;
    const polar = id >= COLUMNS * (COLUMNS / 2);
    let [x, y] = [0, 0];
    if (polar) { // 極を真ん中にした図
      const [far, turn] = [(90 - Math.abs(lat)) / REACH, (lon * Math.PI) / 180];
      [x, y] = [(0.5 + 0.5 * far * Math.cos(turn)) * n - 0.5, (0.5 + 0.5 * far * Math.sin(turn)) * n - 0.5];
    } else [x, y] = [((((lon + 180) / SIDE) % 1) + 1) % 1 * n - 0.5, (((90 - lat) / SIDE) % 1) * n - 0.5];
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const value = (column: number, row: number): number => {
      if (column >= 0 && row >= 0 && column < n && row < n) return q[row * n + column] * step;
      const [over, down] = [Math.floor(column / n), Math.floor(row / n)];
      const east = (id % COLUMNS) + over;
      const beside = polar ? undefined : plates.get(id - (id % COLUMNS) + down * COLUMNS + ((east + COLUMNS) % COLUMNS));
      return beside && beside.n === n ? beside.q[(row - down * n) * n + column - over * n] * beside.step : q[clamp(row, 0, n - 1) * n + clamp(column, 0, n - 1)] * step;
    };
    const [u, v] = [x - i, y - j];
    return (value(i, j) * (1 - u) + value(i + 1, j) * u) * (1 - v) + (value(i, j + 1) * (1 - u) + value(i + 1, j + 1) * u) * v;
  };
}

// 平らな升目(1辺 count 個。左上から)に写す
async function project(area: Area, count: number, load: (id: number) => Promise<Plate>): Promise<Float32Array> {
  const wide = area.side * (1 + 2 * MARGIN);
  const spot = (i: number, j: number) => spotOn(area, ((i + 0.5) / count - 0.5) * wide, (0.5 - (j + 0.5) / count) * wide);
  const needs = new Set<number>();
  for (let j = 0; j <= 64; j++) for (let i = 0; i <= 64; i++) needs.add(idOf(spot((i / 64) * count - 0.5, (j / 64) * count - 0.5)));
  const read = reader(new Map(await Promise.all([...needs].map(async (id) => [id, await load(id)] as const))));
  const out = new Float32Array(count * count);
  for (let j = 0, at = 0; j < count; j++) {
    if (j % 48 === 47) await rest();
    for (let i = 0; i < count; i++) {
      const { lat, lon } = spot(i, j);
      out[at++] = read(lat, lon);
    }
  }
  return out;
}

// ガウス関数でぼかす。広くぼかすときは、64升に縮めて計算する
function blur(from: Float32Array, n: number, sigma: number): Float32Array {
  const out = new Float32Array(n * n);
  if (sigma > 8) {
    const m = 64;
    const [sum, many] = [new Float32Array(m * m), new Float32Array(m * m)];
    for (let j = 0, at = 0; j < n; j++) for (let i = 0; i < n; i++, at++) {
      const cell = Math.floor((j * m) / n) * m + Math.floor((i * m) / n);
      sum[cell] += from[at];
      many[cell]++;
    }
    const soft = blur(sum.map((value, i) => value / many[i]), m, (sigma * m) / n);
    for (let j = 0, at = 0; j < n; j++) {
      const y = clamp(((j + 0.5) * m) / n - 0.5, 0, m - 1.001);
      const [row, v] = [Math.floor(y), y % 1];
      for (let i = 0; i < n; i++, at++) {
        const x = clamp(((i + 0.5) * m) / n - 0.5, 0, m - 1.001);
        const [cell, u] = [row * m + Math.floor(x), x % 1];
        out[at] = (soft[cell] * (1 - u) + soft[cell + 1] * u) * (1 - v) + (soft[cell + m] * (1 - u) + soft[cell + m + 1] * u) * v;
      }
    }
    return out;
  }
  const reach = Math.ceil(3 * sigma);
  const weights = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)));
  const total = weights.reduce((sum, weight) => sum + weight);
  const pass = (source: Float32Array, to: Float32Array, along: number, across: number) => {
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = 0; k < weights.length; k++) sum += weights[k] * source[j * across + clamp(i + k - reach, 0, n - 1) * along];
      to[j * across + i * along] = sum / total;
    }
  };
  const half = new Float32Array(n * n);
  pass(from, half, 1, n);
  pass(half, out, n, 1);
  return out;
}

// 小さいほうから数えた順の値
function ranks(values: Float32Array, ...parts: number[]): number[] {
  const some = new Float32Array(Math.floor(values.length / 7)).map((_, i) => values[7 * i]).sort();
  return parts.map((part) => some[Math.round(part * (some.length - 1))]);
}

function canvasOf(n: number, paint: (data: Uint8ClampedArray) => void): HTMLCanvasElement {
  const canvas = Object.assign(document.createElement('canvas'), { width: n, height: n });
  const pen = canvas.getContext('2d')!;
  const image = pen.createImageData(n, n);
  paint(image.data);
  pen.putImageData(image, 0, 0);
  return canvas;
}

export async function flatten(area: Area, relief: boolean): Promise<HTMLCanvasElement> {
  const photo = area.side > 500 ? 1400 : 1120;
  return relief ? shaded(await project(area, photo / 2, (id) => fetchGrid(area.at, id)), photo / 2) : toned(await project(area, photo, (id) => fetchPhoto(area.at, id)), photo);
}

async function toned(values: Float32Array, n: number): Promise<HTMLCanvasElement> {
  const tone = values.map((value) => Math.log(Math.max(value, 1)));
  await rest();
  const base = blur(tone, n, n / 14);
  await rest();
  for (let i = 0; i < tone.length; i++) tone[i] -= 0.8 * base[i];
  const [low, mid, high] = ranks(tone, 0.004, 0.5, 0.996);
  return canvasOf(n, (data) => {
    for (let i = 0; i < tone.length; i++) {
      const value = 127.5 * (1 + (tone[i] < mid ? (tone[i] - mid) / (mid - low) : (tone[i] - mid) / (high - mid)));
      data.fill(value, 4 * i, 4 * i + 3);
      data[4 * i + 3] = 255;
    }
  });
}

async function shaded(heights: Float32Array, n: number): Promise<HTMLCanvasElement> {
  const fine = blur(heights, n, 1.2);
  await rest();
  // 傾き。next は、となりの升までの番号の差。図の端では、求めない
  const slope = (next: number, place: (i: number) => number) => fine.map((_, i) => (place(i) > 0 && place(i) < n - 1 ? fine[i + next] - fine[i - next] : 0));
  const slopes = [slope(1, (i) => i % n), slope(n, (i) => Math.floor(i / n))];
  const steep = slopes.map((values) => ranks(values.map(Math.abs), 0.97)[0] || 1);
  await rest();
  const wide = blur(heights, n, n / 8);
  const rises = heights.map((value, i) => value - wide[i]);
  const [most] = ranks(rises.map(Math.abs), 0.98);
  return canvasOf(n, (data) => {
    for (let i = 0; i < rises.length; i++) {
      const light = 128 + 63.5 * (clamp(slopes[0][i] / steep[0], -1, 1) + clamp(slopes[1][i] / steep[1], -1, 1));
      const rise = 0.5 + 0.5 * clamp(rises[i] / (most || 1), -1, 1);
      data[4 * i] = light * (0.55 + 0.7 * rise);
      data[4 * i + 1] = light * 0.85;
      data[4 * i + 2] = light * (1.25 - 0.7 * rise);
      data[4 * i + 3] = 255;
    }
  });
}
