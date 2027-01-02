import * as THREE from 'three';
import { BODIES } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import type { Layer, Sample, Spot } from './charted';
import { FINE, isPicture, mapUrl } from './mapped';

// ============================================================
// 近づいた所だけに読み込む、細かい地図と標高(FR-85)。作り方は tools/planets/tiles.py
//  - 北緯67.5度から南緯67.5度までは、11.25度四方の区画。極のまわりは、極を中心にした図1枚
//  - 画面に見えている区画だけを、真ん中に近い順に取り寄せる。置いた区画は、場所を譲るまで使い続ける
//  - 区画は、番号を絵に並ぶ数で割った余りの所に置く。となりの区画ととなり合うので、つなぎ目が出ない
//  - まだ届いていない区画との境が見えないように、濃さを、区画の角ごとに決めて、間をなめらかにつなぐ
//  - 標高は、色を塗るほかに、照準の先の読み取りと断面にも使う
// ============================================================

type Sheet = 'photo' | 'tone' | 'height' | 'relief'; // 写真、見た目の色の明るさ、標高、地面の傾き

// 地図の種類ごとに、重ねる絵。steep は、傾きの画像に入っている、いちばん急な勾配。0なら画像がない
interface Looks {
  sheets: Partial<Record<Layer, Sheet>>;
  steep: number;
}

const LOOKS: Partial<Record<BodyKind, Looks>> = {
  mercury: { sheets: { look: 'tone', photo: 'photo', height: 'height' }, steep: 0 },
  venus: { sheets: { radar: 'photo', height: 'height' }, steep: 0 },
  earth: { sheets: { height: 'height' }, steep: 0 },
  moon: { sheets: { look: 'tone', photo: 'photo', height: 'height' }, steep: 0.7 },
  mars: { sheets: { infra: 'photo', height: 'height' }, steep: 0.55 },
};

export const [COLUMNS, ROWS] = [32, 16]; // 全球を分けたときの、区画の数
const [FIRST, LAST] = [2, 13];    // 区画のある行
const ROWS_USED = LAST - FIRST + 1;
export const SIDE = 360 / COLUMNS; // 区画の1辺(度)
const TILE = 512;                 // 写真と傾きの、1区画の画素の数(1辺)
export const REACH = 30;          // 極の図の、端までの角度(度)
const [NORTH, SOUTH] = [COLUMNS * ROWS, COLUMNS * ROWS + 1]; // 極の図の番号

const LOOK = 0.2;    // 見えている区画を調べ直す間隔(秒)
const STAY = 0.3;    // 照準がこれだけ同じ区画に留まったら、遠くからでも、そこの標高を取り寄せる(秒)
const RAYS = [24, 16] as const; // 調べる点の数。画面を縦横に分けた角
const MARGIN = 1.25; // 画面の少し外まで、先に取り寄せる
const HURRY = 0.35;  // 照準の先が、この間にこれだけ(区画で数えて)動いていたら、止まるまで取り寄せない
const MOST = 6;      // 同時に取り寄せる数
const PUT = 2;       // 1コマに置く数
const FADE = 0.35;   // 現れるまでの時間(秒)
const REST = 10;     // 描かれなくなってから、絵を捨てるまでの時間(秒)
const KEEP = 96;     // 覚えておく、標高の区画の数
const AGAIN = 8000;  // 読み込めなかった区画を、また試すまでの時間(ミリ秒)
const SOFT = 1.25;   // 出し始める縮尺は、はっきり見せる縮尺の何倍か

const two = (n: number) => String(n).padStart(2, '0');
export const fileOf = (id: number): string => (id === NORTH ? 'n' : id === SOUTH ? 's' : `${two(Math.floor(id / COLUMNS))}-${two(id % COLUMNS)}`);
// その地点のある区画か、極の図
export function idOf({ lat, lon }: Spot): number {
  const row = Math.floor((90 - lat) / SIDE);
  return row < FIRST ? NORTH : row > LAST ? SOUTH : row * COLUMNS + (Math.floor((lon + 180) / SIDE) % COLUMNS);
}
const { clamp, smoothstep, lerp, degToRad, radToDeg } = THREE.MathUtils;

// 画像を取り寄せる。縦に並んだ2枚の絵なら、分けて返す
async function fetchPicture(url: string, signal: AbortSignal, parts: number): Promise<THREE.Texture[]> {
  const reply = await fetch(mapUrl(url), { signal });
  if (!reply.ok) throw new Error(`${url}: ${reply.status}`);
  const image = await createImageBitmap(await reply.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  if (parts === 1) return [new THREE.Texture(image)];
  const tall = image.height / parts;
  const cut = await Promise.all(Array.from({ length: parts }, (_, i) => createImageBitmap(image, 0, i * tall, image.width, tall)));
  image.close();
  return cut.map((part) => new THREE.Texture(part));
}

const drop = (part: THREE.Texture) => (part.image as Partial<ImageBitmap>).close?.();

// ---- 標高 ----

export interface Grid {
  n: number;     // 升目の数(1辺)
  step: number;  // 値の刻み(m)
  q: Int16Array; // 刻みで割った標高
}

// 升目を読む。並べ方は tiles.py の pack_heights()。大きな図では、途中で手を離して、画面を止めない
async function unpack(bytes: Uint8Array): Promise<Grid> {
  const count = (bytes.length - 2) / 2;
  const n = Math.sqrt(count);
  const q = new Int16Array(count);
  for (let y = 0, i = 0; y < n; y++) {
    if (y % 128 === 127 && n > 256) await new Promise((done) => { setTimeout(done); });
    for (let x = 0; x < n; x++, i++) {
      const code = bytes[2 + i] | (bytes[2 + count + i] << 8);
      const [left, up] = [x ? q[i - 1] : 0, y ? q[i - n] : 0];
      let guess = x ? left : up;
      if (x && y) {
        const corner = q[i - n - 1];
        guess = corner >= Math.max(left, up) ? Math.min(left, up) : corner <= Math.min(left, up) ? Math.max(left, up) : left + up - corner;
      }
      q[i] = guess + ((code >>> 1) ^ -(code & 1));
    }
  }
  return { n, step: (bytes[0] | (bytes[1] << 8)) / 2, q };
}

// 1区画の標高を取り寄せる
export async function fetchGrid(kind: BodyKind, id: number): Promise<Grid> {
  const reply = await fetch(mapUrl(`fine/${kind}/height/${fileOf(id)}.bin`));
  if (!reply.ok || !reply.body) throw new Error(`標高 ${fileOf(id)}: ${reply.status}`);
  return unpack(new Uint8Array(await new Response(reply.body.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()));
}

class Heights {
  private readonly grids = new Map<number, Grid>(); // 使った順
  private readonly coming = new Map<number, Promise<Grid>>();
  private readonly failed = new Map<number, number>();

  constructor(private readonly kind: BodyKind) {}

  // 取り寄せている途中か
  waits(id: number): boolean {
    return this.coming.has(id);
  }

  get busy(): boolean {
    return this.coming.size > 0;
  }

  load(id: number): Promise<Grid> {
    const grid = this.grids.get(id);
    if (grid) return Promise.resolve(grid);
    const now = this.coming.get(id) ?? this.fetch(id).finally(() => this.coming.delete(id));
    this.coming.set(id, now);
    return now;
  }

  // 取り寄せておく。読み込めなかったら、しばらくしてから、また試す
  want(id: number): void {
    if (this.grids.has(id) || this.coming.has(id) || this.failed.get(id)! > performance.now()) return;
    this.load(id).catch(() => this.failed.set(id, performance.now() + AGAIN));
  }

  private async fetch(id: number): Promise<Grid> {
    const grid = await fetchGrid(this.kind, id);
    this.grids.set(id, grid);
    if (this.grids.size > KEEP) this.grids.delete(this.grids.keys().next().value!);
    return grid;
  }

  private use(id: number): Grid | undefined {
    const grid = this.grids.get(id);
    if (!grid) return undefined;
    this.grids.delete(id);
    this.grids.set(id, grid);
    return grid;
  }

  // その地点の標高(m)。まわりの4つの升から求める。まだ届いていなければ null
  at(lat: number, lon: number): number | null {
    const [x, y] = [((((lon + 180) / SIDE) % COLUMNS) + COLUMNS) % COLUMNS, (90 - lat) / SIDE];
    const [column, row] = [Math.floor(x), Math.floor(y)];
    const grid = row >= FIRST && row <= LAST ? this.use(row * COLUMNS + column) : undefined;
    if (!grid) return this.polar(lat, lon);
    const { n } = grid;
    // となりの区画がまだなければ、この区画の端の値を使う
    const read = (i: number, j: number): number => {
      const [over, down] = [Math.floor(i / n), Math.floor(j / n)];
      const beside = over || down ? this.grids.get((row + down) * COLUMNS + ((column + over + COLUMNS) % COLUMNS)) : grid;
      return beside ? beside.q[(j - down * n) * n + (i - over * n)] * beside.step : grid.q[clamp(j, 0, n - 1) * n + clamp(i, 0, n - 1)] * grid.step;
    };
    return between((x - column) * n - 0.5, (y - row) * n - 0.5, read);
  }

  private polar(lat: number, lon: number): number | null {
    const turn = (90 - Math.abs(lat)) / REACH;
    const grid = turn < 0.99 ? this.use(lat > 0 ? NORTH : SOUTH) : undefined;
    if (!grid) return null;
    const { n, step, q } = grid;
    const [x, y] = [Math.cos(degToRad(lon)), Math.sin(degToRad(lon))];
    return between((0.5 + 0.5 * turn * x) * n - 0.5, (0.5 + 0.5 * turn * y) * n - 0.5, (i, j) => q[j * n + i] * step);
  }
}

function between(x: number, y: number, read: (i: number, j: number) => number): number {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  return lerp(lerp(read(i, j), read(i + 1, j), x - i), lerp(read(i, j + 1), read(i + 1, j + 1), x - i), y - j);
}

// 半精度の浮動小数で、標高(km)を画像に入れる
function heightPicture({ n, step, q }: Grid): THREE.DataTexture {
  const data = new Uint16Array(q.length);
  for (let i = 0; i < q.length; i++) data[i] = THREE.DataUtils.toHalfFloat((q[i] * step) / 1000);
  return new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.HalfFloatType);
}

// ---- 区画を並べる絵 ----

// 中身のない絵を用意する。layers が2なら、2枚重ね
function emptyPicture(wide: number, tall: number, layers: number, high: boolean): THREE.DataTexture | THREE.DataArrayTexture {
  const texture = layers > 1 ? new THREE.DataArrayTexture(null, wide, tall, layers) : new THREE.DataTexture(null, wide, tall);
  texture.format = THREE.RedFormat;
  texture.type = high ? THREE.HalfFloatType : THREE.UnsignedByteType;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = high ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = !high;
  texture.anisotropy = high ? 1 : 8;
  texture.source.dataReady = false;
  texture.needsUpdate = true;
  return texture;
}

// 絵の、at の所へ置く。縮めた絵は、最後の1枚を置いたあとに作る
function place(renderer: THREE.WebGLRenderer, parts: readonly THREE.Texture[], to: THREE.Texture, at: THREE.Vector3): void {
  const shrunk = to.minFilter === THREE.LinearMipmapLinearFilter;
  parts.forEach((part, i) => {
    to.generateMipmaps = shrunk && i === parts.length - 1;
    at.z = i;
    renderer.copyTextureToTexture(part, to, null, at);
    drop(part);
  });
}

class Pane {
  readonly texture: THREE.DataTexture | THREE.DataArrayTexture;
  wants: number[] = []; // 置きたい区画。先に取り寄せる順
  private readonly held: Int16Array; // 升ごとに、置いてある区画
  private readonly coming = new Map<number, AbortController>();
  private readonly failed = new Map<number, number>();
  private came: { id: number; parts: THREE.Texture[] }[] = []; // 届いて、まだ置いていない区画
  private made = false;

  constructor(readonly across: number, readonly down: number, private readonly size: number, layers: number, high: boolean,
    private readonly load: (id: number, signal: AbortSignal) => Promise<THREE.Texture[]>) {
    this.texture = emptyPicture(across * size, down * size, layers, high);
    this.texture.wrapS = this.texture.wrapT = THREE.RepeatWrapping;
    this.held = new Int16Array(across * down).fill(-1);
  }

  private slot(id: number): number {
    return (id % this.across) + this.across * (Math.floor(id / COLUMNS) % this.down); // 列の数は、across で割り切れる
  }

  has(id: number): boolean {
    return this.held[this.slot(id)] === id;
  }

  get busy(): number {
    return this.coming.size + this.came.length;
  }

  // 置きたい区画を、真ん中に近い順に受け取る。同じ升に入る物は、近いほうだけを置く。いらなくなった物は、取りやめる
  aim(near: readonly number[]): void {
    const taken = new Set<number>();
    this.wants = near.filter((id) => {
      const slot = this.slot(id);
      if (taken.has(slot)) return false;
      taken.add(slot);
      return !this.has(id);
    });
    for (const [id, stop] of this.coming) {
      if (this.wants.includes(id)) continue;
      this.coming.delete(id);
      stop.abort();
    }
    this.came = this.came.filter(({ id, parts }) => this.wants.includes(id) || parts.forEach(drop));
  }

  next(): number | undefined {
    const now = performance.now();
    return this.wants.find((id) => !this.coming.has(id) && !this.came.some((one) => one.id === id) && !(this.failed.get(id)! > now));
  }

  start(id: number): void {
    const stop = new AbortController();
    this.coming.set(id, stop);
    this.load(id, stop.signal).then((parts) => {
      if (this.coming.get(id) !== stop) return parts.forEach(drop);
      this.coming.delete(id);
      this.came.push({ id, parts });
    }, () => {
      if (this.coming.get(id) !== stop) return;
      this.coming.delete(id);
      this.failed.set(id, performance.now() + AGAIN);
    });
  }

  // 届いた区画を1つ置く。置く物がなければ false
  put(renderer: THREE.WebGLRenderer): boolean {
    const one = this.came.shift();
    if (!one) return false;
    if (!this.made) renderer.initTexture(this.texture);
    this.made = true;
    const slot = this.slot(one.id);
    place(renderer, one.parts, this.texture, new THREE.Vector3((slot % this.across) * this.size, Math.floor(slot / this.across) * this.size));
    this.held[slot] = one.id;
    this.wants = this.wants.filter((id) => id !== one.id);
    return true;
  }

  close(): void {
    this.aim([]);
    this.texture.dispose();
  }
}

// 極の図。pole は、北極なら1、南極なら-1
class Cap {
  texture: THREE.Texture | null = null;
  share = 0; // 濃さ
  lost = Infinity; // 読み込めなかったときに、また試す時刻
  private came: THREE.Texture[] | null = null;
  private readonly stop = new AbortController();

  constructor(readonly pole: number, load: (signal: AbortSignal) => Promise<THREE.Texture[]>, private readonly high: boolean) {
    load(this.stop.signal).then((parts) => {
      if (this.stop.signal.aborted) parts.forEach(drop);
      else this.came = parts;
    }, () => { this.lost = performance.now() + AGAIN; });
  }

  get busy(): boolean {
    return !this.texture && this.lost === Infinity;
  }

  // 届いた図を置く。置く物がなければ false
  put(renderer: THREE.WebGLRenderer): boolean {
    const { came } = this;
    if (!came) return false;
    const { width, height } = came[0].image as { width: number; height: number };
    this.texture = emptyPicture(width, height, came.length, this.high);
    renderer.initTexture(this.texture);
    place(renderer, came, this.texture, new THREE.Vector3());
    this.came = null;
    return true;
  }

  close(): void {
    this.stop.abort();
    this.came?.forEach(drop);
    this.texture?.dispose();
  }
}

// ---- まとめ ----

export type FineUniforms = Record<'uTile' | 'uCap' | 'uReady' | 'uLean' | 'uCapLean' | 'uPane' | 'uCaps' | 'uNear', THREE.IUniform>;

export class FineMaps {
  readonly grain: number; // 標高の升目の間隔(m)
  private readonly looks: Looks;
  private readonly grid: number; // 標高の、1区画の升目の数(1辺)
  private readonly heights: Heights;
  private readonly size: number; // 赤道半径(km)
  // 2つずつある物は、地図の絵と、地面の傾き
  private readonly panes: [Pane | null, Pane | null] = [null, null];
  private readonly caps: [Cap | null, Cap | null] = [null, null];
  private readonly corners = [0, 1].map(() => ({ now: new Float32Array(COLUMNS * (ROWS + 1)), to: new Uint8Array(COLUMNS * (ROWS + 1)) }));
  private readonly near = [0, 0]; // 近づき具合と、その行き先
  private readonly nearTo = [0, 0];
  private readonly ready: THREE.DataTexture;
  private readonly seen = new Map<number, { away: number; scale: number }>(); // 見えている区画の、画面の真ん中からの遠さと、1pxの長さ(km)
  private layer: Layer | null = null;
  private sheet: Sheet | null = null;
  private pole = 0; // 北極のまわりが見えていれば1、南極なら-1
  private centre: [number, number] = [0, 0]; // 照準の先の、区画で数えた位置
  private hurry = false;
  private still = true;
  private aimed = -1; // 照準の先の区画と、そこに留まっている時間
  private stay = 0;
  private zoom = 1;
  private dt = 0;
  private wait = 0;
  private unseen = 0;

  // eye と shape は、天体に固定した座標でのカメラの位置と、楕円体の3つの軸の長さ(赤道半径を1とする)。turn は、その座標への回転
  constructor(private readonly kind: BodyKind, private readonly small: boolean, private readonly u: FineUniforms,
    private readonly eye: THREE.Vector3, private readonly shape: THREE.Vector3, private readonly turn: THREE.Matrix4) {
    this.looks = LOOKS[kind]!;
    this.grid = FINE[kind]!;
    this.size = BODIES[kind].equator;
    this.heights = new Heights(kind);
    this.grain = (2000 * Math.PI * this.size) / (COLUMNS * this.grid);
    this.ready = new THREE.DataTexture(new Uint8Array(COLUMNS * (ROWS + 1) * 4), COLUMNS, ROWS + 1);
    this.ready.wrapS = THREE.RepeatWrapping;
    this.ready.magFilter = this.ready.minFilter = THREE.LinearFilter;
    this.ready.needsUpdate = true;
    u.uReady.value = this.ready;
  }

  // まだ届いていない物があるか
  get busy(): boolean {
    return this.heights.busy || this.caps.some((cap) => cap?.busy) || this.panes.some((pane) => pane && pane.busy + pane.wants.length > 0);
  }

  // 毎フレーム呼ぶ。zoom は、1ラジアンの長さ(px)。still でなければ(自転の早送りなど)、新しくは取り寄せない
  step(dt: number, layer: Layer, zoom: number, still: boolean): void {
    [this.dt, this.zoom, this.still] = [dt, zoom, still];
    if (layer !== this.layer) {
      this.layer = layer;
      this.wait = 0;
      const sheet = this.looks.sheets[layer] ?? null;
      if (sheet !== this.sheet) this.shut(0);
      this.sheet = sheet;
    }
    this.unseen += dt;
    if (this.unseen > REST && (this.panes[0] ?? this.panes[1])) { // 使っていない間は、画像の記憶を空ける
      this.shut(0);
      this.shut(1);
    }
  }

  private shut(k: 0 | 1): void {
    this.panes[k]?.close();
    this.caps[k]?.close();
    this.panes[k] = this.caps[k] = null;
    this.corners[k].now.fill(0);
    this.corners[k].to.fill(0);
    this.near[k] = this.nearTo[k] = 0;
    this.write();
  }

  // 描く直前に呼ぶ
  draw(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void {
    this.unseen = 0;
    this.wait -= this.dt;
    if (this.wait <= 0) {
      this.wait = LOOK;
      this.look(camera);
      this.choose(renderer.getPixelRatio());
    }
    this.feed();
    let left = PUT;
    for (const one of [...this.caps, ...this.panes]) while (left > 0 && one?.put(renderer)) left--;
    if (left < PUT) this.weigh();
    this.fade();
  }

  // 画面を縦横に分けた角から、見えている区画を調べる
  private look(camera: THREE.PerspectiveCamera): void {
    const { seen, eye, shape, turn, zoom, size } = this;
    seen.clear();
    const from = eye.clone().divide(shape);
    const c = from.lengthSq() - 1;
    const [way, d] = [new THREE.Vector3(), new THREE.Vector3()];
    const cast = (x: number, y: number): Spot & { far: number } | null => {
      way.set(x, y, 0.5).unproject(camera).sub(camera.position).transformDirection(turn);
      d.copy(way).divide(shape);
      const [a, b] = [d.lengthSq(), from.dot(d)];
      const root = b * b - a * c;
      const far = root < 0 ? -1 : (-b - Math.sqrt(root)) / a;
      if (far < 0) return null;
      way.multiplyScalar(far).add(eye);
      return { lat: radToDeg(Math.atan2(way.y, Math.hypot(way.x, way.z))), lon: radToDeg(Math.atan2(-way.z, way.x)), far };
    };
    let [north, south] = [0, 0];
    const [across, down] = RAYS;
    for (let j = 0; j <= down; j++) {
      for (let i = 0; i <= across; i++) {
        const [x, y] = [(2 * i) / across - 1, 1 - (2 * j) / down];
        const hit = cast(MARGIN * x, MARGIN * y);
        if (!hit) continue;
        north = Math.max(north, hit.lat);
        south = Math.min(south, hit.lat);
        const id = idOf(hit);
        if (id >= NORTH) continue;
        const [away, scale] = [Math.hypot(camera.aspect * x, y), (hit.far * size) / zoom];
        const one = seen.get(id);
        if (one) [one.away, one.scale] = [Math.min(one.away, away), Math.min(one.scale, scale)];
        else seen.set(id, { away, scale });
      }
    }
    this.pole = Math.max(north, -south) < 62 ? 0 : north > -south ? 1 : -1;
    const hit = cast(0, 0);
    if (!hit) return;
    const at: [number, number] = [(hit.lon + 180) / SIDE, (90 - hit.lat) / SIDE];
    this.hurry = Math.hypot(((at[0] - this.centre[0] + 1.5 * COLUMNS) % COLUMNS) - COLUMNS / 2, at[1] - this.centre[1]) > HURRY && Math.abs(hit.lat) < 75;
    this.centre = at;
  }

  // 重ねる区画と、極の図を決める
  private choose(ratio: number): void {
    const { looks, sheet, layer, seen, size, pole } = this;
    const calm = this.still && !this.hurry;
    const sharp = this.small || ratio >= 2 ? 3.6 : 2.8; // 1px が、細かい地図の何画素分になるまで近づいたら、はっきり見せるか
    const closest = Math.min(...[...seen.values()].map(({ scale }) => scale));
    const names = [sheet, looks.steep && !isPicture(layer!) ? 'relief' : null] as const;
    for (const k of [0, 1] as const) {
      const name = names[k];
      const limit = name ? (sharp * 2 * Math.PI * size) / (COLUMNS * (name === 'height' ? this.grid : TILE)) : 0;
      this.nearTo[k] = name && seen.size ? 1 - smoothstep(closest, limit, SOFT * limit) : 0;
      const near = [...seen].filter(([, { scale }]) => scale < SOFT * limit).sort(([, a], [, b]) => a.away - b.away).map(([id]) => id);
      if (name && near.length) this.panes[k] ??= this.pane(name);
      if (calm) this.panes[k]?.aim(near);
      const cap = this.caps[k];
      if (cap && (cap.pole === -pole || cap.lost < performance.now())) {
        cap.close();
        this.caps[k] = null;
      }
      if (calm && pole && name && name !== 'tone' && this.nearTo[k] > 0) this.caps[k] ??= this.cap(name);
    }
    this.weigh();
  }

  // 絵か標高を取り寄せて、画像にする
  private load(name: Sheet, id: number, signal: AbortSignal): Promise<THREE.Texture[]> {
    return name === 'height' ? this.heights.load(id).then((grid) => [heightPicture(grid)])
      : fetchPicture(`fine/${this.kind}/${name}/${fileOf(id)}.webp`, signal, name === 'relief' ? 2 : 1);
  }

  private pane(name: Sheet): Pane {
    const { small, grid } = this;
    const upright = window.innerHeight > window.innerWidth;
    const high = name === 'height';
    const [across, down] = !small ? [8, 6] : upright ? [4, 6] : [8, 4];
    const more = high ? 2 : 1; // 標高は升目が粗いので、もっと広い範囲に重ねる
    return new Pane(Math.min(16, more * across), Math.min(ROWS_USED, more * down), high ? grid : TILE, name === 'relief' ? 2 : 1, high, (id, signal) => this.load(name, id, signal));
  }

  private cap(name: Sheet): Cap {
    return new Cap(this.pole, (signal) => this.load(name, this.pole > 0 ? NORTH : SOUTH, signal), name === 'height');
  }

  // 空きがあれば、真ん中に近い物から取り寄せる
  private feed(): void {
    if (!this.still || this.hurry) return;
    const open = this.panes.filter((pane) => pane !== null);
    const away = (id: number) => this.seen.get(id)?.away ?? 9;
    for (let free = MOST - open.reduce((sum, pane) => sum + pane.busy, 0); free > 0; free--) {
      const [next] = open.flatMap((pane) => { const id = pane.next(); return id === undefined ? [] : [{ pane, id }]; }).sort((a, b) => away(a.id) - away(b.id));
      if (!next) return;
      next.pane.start(next.id);
    }
  }

  // 角の濃さの行き先。まわりに、見えているのに届いていない区画があれば、薄くする
  private weigh(): void {
    this.panes.forEach((pane, k) => {
      const { to } = this.corners[k];
      to.fill(0);
      if (!pane) return;
      for (let j = FIRST; j <= LAST + 1; j++) {
        for (let i = 0; i < COLUMNS; i++) {
          let [any, all] = [false, true];
          for (const row of [j - 1, j]) {
            if (row < FIRST || row > LAST) continue;
            for (const column of [(i + COLUMNS - 1) % COLUMNS, i]) {
              const id = row * COLUMNS + column;
              if (pane.has(id)) any = true;
              else if (this.seen.has(id)) all = false;
            }
          }
          to[j * COLUMNS + i] = any && all ? 1 : 0;
        }
      }
    });
    this.write();
  }

  private fade(): void {
    const step = this.dt / FADE;
    const toward = (now: number, to: number) => clamp(to, now - step, now + step);
    let moved = false;
    this.corners.forEach(({ now, to }, k) => {
      if (this.near[k] !== this.nearTo[k]) moved = true;
      this.near[k] = toward(this.near[k], this.nearTo[k]);
      for (let i = 0; i < now.length; i++) {
        if (now[i] === to[i]) continue;
        now[i] = toward(now[i], to[i]);
        moved = true;
      }
      const cap = this.caps[k];
      if (cap?.texture && cap.share < 1) {
        cap.share = toward(cap.share, 1);
        moved = true;
      }
    });
    if (moved) this.write();
  }

  // 描く計算に渡す値を書く
  private write(): void {
    const { u, panes, caps, near } = this;
    const data = this.ready.image.data as Uint8Array;
    this.corners.forEach(({ now }, k) => {
      for (let i = 0; i < now.length; i++) {
        data[4 * i + k] = Math.round(255 * now[i] * near[k]);
        data[4 * i + 2 + k] = i < COLUMNS * ROWS && panes[k]?.has(i) ? 255 : 0;
      }
    });
    this.ready.needsUpdate = true;
    const size = (pane: Pane | null) => (pane ? [pane.across, pane.down] : [1, 1]);
    [u.uTile.value, u.uLean.value] = panes.map((pane) => pane?.texture ?? null);
    [u.uCap.value, u.uCapLean.value] = caps.map((cap) => cap?.texture ?? null);
    (u.uPane.value as THREE.Vector4).fromArray(panes.flatMap(size));
    (u.uCaps.value as THREE.Vector4).set((caps[0]?.share ?? 0) * near[0], (caps[1]?.share ?? 0) * near[1], (caps[0] ?? caps[1])?.pole ?? 0, panes[1] ?? caps[1] ? this.looks.steep : 0);
    u.uNear.value = near[0] + near[1] === 0 ? 0 : this.sheet === 'tone' ? 2 : 1;
  }

  // ---- 読み取り ----

  // その地点に、細かい絵を重ねているときの、1画素の長さ(m)
  pixelAt(spot: Spot): number | null {
    if (!this.sheet || this.sheet === 'height' || this.near[0] < 0.5) return null;
    const id = idOf(spot);
    return (id >= NORTH ? this.caps[0]?.texture : this.panes[0]?.has(id)) ? (2000 * Math.PI * this.size) / (COLUMNS * TILE) : null;
  }

  // その地点の標高。grain(m)より細かい起伏は、ならす。まだ届いていなければ null
  sample({ lat, lon }: Spot, grain: number): Sample | null {
    const { heights, size } = this;
    const many = Math.min(4, Math.round(grain / this.grain));
    const middle = heights.at(lat, lon);
    if (middle === null || many < 2) return middle === null ? null : { height: middle, grain: this.grain };
    const step = radToDeg(grain / 1000 / size) / many;
    let [sum, count] = [0, 0];
    for (let k = 0; k < many * many; k++) {
      const [x, y] = [(k % many) - (many - 1) / 2, Math.floor(k / many) - (many - 1) / 2];
      const height = heights.at(clamp(lat + y * step, -90, 90), lon + (x * step) / Math.max(0.02, Math.cos(degToRad(lat))));
      if (height === null) continue; // となりの区画が、まだ届いていない
      sum += height;
      count++;
    }
    return { height: count ? sum / count : middle, grain };
  }

  // その地点の標高を取り寄せる。届くのを待っているところなら true
  want(spot: Spot): boolean {
    const id = idOf(spot);
    this.heights.want(id);
    return this.heights.waits(id);
  }

  // 照準の先の地点。毎フレーム呼ぶ
  dwell(spot: Spot | null): void {
    const id = spot ? idOf(spot) : -1;
    this.stay = id === this.aimed ? this.stay + this.dt : 0;
    this.aimed = id;
    if (spot && this.still && this.stay > STAY) this.heights.want(id);
  }

  close(): void {
    this.shut(0);
    this.shut(1);
    this.ready.dispose();
  }
}
