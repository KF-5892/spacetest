import { Blocks } from './blocks';
import { readLand } from './land';
import type { CityName } from './palette';
import { suburb } from './suburb';
import type { Cover } from './suburb';
import { BLOCK, buildTall, buildTile, readTile, TILE, transferables } from './tile';
import type { CityFacts, RawTile, TallParts, TileParts } from './tile';
import { inflate } from './unpack';

// 街のデータを取り寄せて、描くための形にする裏の処理。画面の動きを止めないよう、本体とは別に動かす

export interface Opening { // 本体から、最初に1度だけ送る
  base: string; // データの置き場所(絶対URL)
  name: CityName;
}
export interface Wanted { // 要る区画。先に要る順。送るたびに、前の頼みと入れ替わる
  want: [number, number][];
}
export type Delivery =
  | { land: Float32Array<ArrayBuffer>[] }
  | { tall: TallParts }
  | { tile: [number, number]; parts: TileParts };

const AT_ONCE = 4; // 同時に取り寄せる数
const AGAIN = 3000; // 取り寄せに失敗したら、この時間(ms)をおいてやり直す

let base = '';
let facts: CityFacts | null = null;
let half = 0;
let places: [number, number][] = []; // 区画ごとの、tiles.bin の中での位置と長さ
let whole: ArrayBuffer | null = null; // 部分ごとに取り寄せられないサーバーでは、全体を持っておく
let cover: Cover | null = null;
let wide: Promise<Cover | null> | null = null; // cover の範囲より外で使う、粗いもの。行ったときに取り寄せる
let high = new Map<string, Blocks>(); // 高い建物。郊外の家が、その中に建たないようにする
let queue: [number, number][] = [];
const busy = new Set<string>();

const post = (message: Delivery, move: Transferable[]) => (self as unknown as Worker).postMessage(message, move);

async function load(file: string, range?: [number, number]): Promise<ArrayBuffer> {
  for (;;) {
    try {
      const reply = await fetch(base + file, range && { headers: { Range: `bytes=${range[0]}-${range[0] + range[1] - 1}` } });
      if (reply.ok) {
        const body = await reply.arrayBuffer();
        if (!range || reply.status === 206) return body;
        whole = body;
        return body.slice(range[0], range[0] + range[1]);
      }
      console.warn(`${file}: ${reply.status}`);
    } catch (error) {
      console.warn(`${file} を読み込めませんでした`, error);
    }
    await new Promise((resolve) => setTimeout(resolve, AGAIN));
  }
}

async function open({ base: at, name }: Opening): Promise<void> {
  base = at;
  const [index, ground, towers, shares] = await Promise.all([load('city.json'), load('land.bin').then(inflate), load('tall.bin').then(inflate), readCover('cover.webp', 'ground1.webp', 40960)]);
  const { half: h, tiles, tall, roofs } = JSON.parse(new TextDecoder().decode(index));
  const land = readLand(ground);
  half = h;
  places = tiles;
  facts = { name, roofs, land };
  cover = shares;
  post({ land }, []);
  const parts = buildTall(towers, tall, facts);
  high = new Map(parts.blocks.map(({ x, z, blocks }) => [`${x},${z}`, new Blocks(structuredClone(blocks))]));
  post({ tall: parts }, transferables(parts));
  void pump();
}

// 市街地・木・陸の割合を、画像から読む
async function readCover(file: string, picture: string, reach: number): Promise<Cover | null> {
  const side = 1024;
  const pixels = async (file: string) => {
    const image = await createImageBitmap(new Blob([await load(file)]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none', resizeWidth: side, resizeHeight: side });
    const context = new OffscreenCanvas(side, side).getContext('2d', { willReadFrequently: true })!;
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, side, side).data;
  };
  try {
    const [shares, ground] = await Promise.all([pixels(file), pixels(picture)]);
    const pick = (data: Uint8ClampedArray, channel: number) => Uint8Array.from({ length: side * side }, (_, i) => data[4 * i + channel]);
    return { side, half: reach, wood: pick(shares, 0), built: pick(shares, 1), land: pick(ground, 3) };
  } catch (error) {
    console.warn('郊外の家並みは作れません', error); // OffscreenCanvas のない古いブラウザー
    return null;
  }
}

async function pump(): Promise<void> {
  while (facts && busy.size < AT_ONCE && queue.length) {
    const [x, z] = queue.shift()!;
    const key = `${x},${z}`;
    if (busy.has(key)) continue;
    busy.add(key);
    void fetchTile(x, z, facts).finally(() => {
      busy.delete(key);
      void pump();
    });
  }
}

// 1つ作るごとに、新しい頼みが届いていないかを見る。続けて作ると、速く飛んだときに、もう要らない区画ばかり作ってしまう
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve));

async function fetchTile(x: number, z: number, city: CityFacts): Promise<void> {
  const mapped = Math.min(x, z) >= -half && Math.max(x, z) < half;
  let raw: RawTile;
  if (mapped) {
    const [offset, length] = places[(z + half) * 2 * half + x + half];
    const packed = whole ? whole.slice(offset, offset + length) : await load('tiles.bin', [offset, length]);
    raw = readTile(await inflate(packed), x, z, city);
  } else if (cover) {
    await breathe();
    const covers = [cover];
    if (Math.max(-x, x + 1, -z, z + 1) * TILE > 0.9 * cover.half) {
      const far = await (wide ??= readCover('cover-wide.webp', 'ground2.webp', 163840));
      if (far) covers.push(far);
    }
    raw = suburb(x, z, city, covers, (px, pz) => {
      const [i, j] = [Math.floor(px / BLOCK), Math.floor(pz / BLOCK)];
      const blocks = high.get(`${i},${j}`);
      return blocks !== undefined && blocks.push(px - i * BLOCK, pz - j * BLOCK, 0, 0, 9) !== null;
    });
  } else raw = { buildings: [], roads: [], plots: [], pools: [], trees: { spots: new Float32Array(0), shade: new Uint8Array(2500) } };
  const parts = buildTile(raw, x, z, city);
  post({ tile: [x, z], parts }, transferables(parts));
}

self.onmessage = ({ data }: MessageEvent<Opening | Wanted>) => {
  if ('base' in data) void open(data);
  else {
    queue = data.want;
    void pump();
  }
};
