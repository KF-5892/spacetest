import * as THREE from 'three';
import { earthAir } from '../../atmosphere';
import { bakedNoise } from '../noise';
import type { SharedUniforms } from '../planets';
import { ViewWedge } from '../scatter';
import { loudness } from '../surface';
import type { Detail, Surface } from '../surface';
import { createCitySky } from './air';
import { Blocks } from './blocks';
import type { Delivery, Opening, Wanted } from './city.worker';
import { createSolidMaterial, solidGeometry } from './facade';
import { createGreenery } from './greenery';
import type { Greenery } from './greenery';
import { createCityGround, createPoolMaterial, pictureGlsl } from './ground';
import type { CityGround } from './ground';
import { createGroundMap, createPaintMaterials, groundMapGlsl } from './groundmap';
import type { GroundMap, PaintMaterials, Rect } from './groundmap';
import { landAt, landTextures } from './land';
import { TOWERS } from './models';
import type { CityPlace } from './places';
import { BLOCK, TILE } from './tile';
import type { Fill, TallParts, TileParts } from './tile';

// ============================================================
// 実在の街。地図のデータから、建物・道路・水面・木を組み立てて、その中を飛ぶ
//  - 近くの 1km 四方の区画だけを、裏の処理(city.worker.ts)が取り寄せて形にする。地図のデータの外では、架空の郊外を作る
//  - 高い建物と橋は、街全体の分をはじめから置いておく
//  - 道路や影は、地面の絵(groundmap.ts)に描いてから貼る
// ============================================================

const HOP = 9;             // 屋根がこれより高くそびえていれば壁とみなし、低ければ乗り越える
const WALL_GAP = 4;        // 壁との最低の隔たり
const DECK_HOP = 3;        // 高架の路面がこれより上にあれば、その下をくぐれる
const TALL_REACH = 12600;  // 高い建物を描く距離
const PICTURES = 4;         // 降りる前に取り寄せる画像の数
const AHEAD = 1000;         // 飛んでいく先の、これだけ前の地点に近い区画から取り寄せる
const OUTSKIRTS = 25000;    // 街の中心からこれだけ離れたら、さらに遠くの市街と木の割合も取り寄せる

interface Plan { // 画面の大きさと性能に応じた、描く範囲
  tiles: number;    // 区画を読み込む距離
  whole: number;    // 小さい建物まで描く距離
  half: number;     // 中くらいの建物まで描く距離
  sheet: number;    // 地面の絵の大きさ(画素)
  sheets: number;   // 地面の絵の枚数
  decks: number;    // 高架を描く距離
}
const PLANS: Record<Detail, Plan> = {
  full: { tiles: 3300, whole: 1500, half: 2400, sheet: 2048, sheets: 4, decks: 6000 },
  coarse: { tiles: 1900, whole: 900, half: 1300, sheet: 1024, sheets: 4, decks: 3500 },
  lite: { tiles: 1300, whole: 650, half: 900, sheet: 1024, sheets: 3, decks: 2500 },
};

interface Tile {
  x: number;
  z: number;
  group: THREE.Group;
  solid: THREE.Mesh;
  parts: TileParts;
  blocks: Blocks;
  colours: THREE.Mesh[]; // 地面の絵に描く物
  shades: THREE.Mesh[];
}

interface Standing { // いつも置いてある、高い建物と橋
  mesh: THREE.Mesh;
  shade: THREE.Mesh;
  x: number;
  z: number;
  half: number; // 広がりの半分
  high: number; // いちばん高い所
  ends: number[];
  main: number;
  deck: boolean;
}

export interface City extends Surface {
  readonly place: CityPlace;
}

const QUAD = new THREE.PlaneGeometry(2, 2);

export function createCity(renderer: THREE.WebGLRenderer, place: CityPlace, shared: SharedUniforms, detail: () => Detail): City {
  const group = new THREE.Group();
  group.visible = false;
  const base = new URL(`${import.meta.env.BASE_URL}earth/${place.name}/`, document.baseURI).href;
  const [azimuth, height] = place.sun.map((v) => THREE.MathUtils.degToRad(v));
  const sun = new THREE.Vector3(Math.sin(azimuth) * Math.cos(height), Math.sin(height), -Math.cos(azimuth) * Math.cos(height));

  let open: Opened | null = null;
  const land = (x: number, z: number): number => (open?.land ? landAt(open.land, x, z) : 0);
  const point = ([x, y, z]: readonly number[]) => new THREE.Vector3(x, land(x, z) + y, z);

  return {
    id: place.name,
    kind: 'earth',
    label: place.label,
    credit: '地図データ © OpenStreetMap contributors, Overture Maps Foundation、国土交通省 PLATEAU(東京)、IGN(パリ)',
    place,
    group,
    sunDir: null,
    sea: false,
    ceiling: 1500,
    cruise: place.cruise,
    range: [2, 400000],
    get landmarks() {
      return open?.landmarks ?? [];
    },
    get ready() {
      return open?.ready ?? false;
    },
    get progress() {
      return open?.progress ?? 0;
    },
    get busy() {
      return open?.busy ?? true;
    },
    prepare() {
      open ??= new Opened(renderer, place, shared, group, sun, base, PLANS[detail()]);
      open.prepare();
    },
    close() {
      open?.close();
      open = null;
    },
    heightAt(x, z, y) {
      const ground = land(x, z);
      return y === undefined ? ground : Math.max(ground, open?.roofBelow(x, z, y) ?? ground);
    },
    wrap: () => {},
    keepOffWalls(pos) {
      open?.keepOffWalls(pos);
    },
    spawn: () => ({ pos: point(place.start.at), look: point(place.start.look) }),
    follow(camera, _touring, level) {
      open?.follow(camera, level);
    },
    hear: (pos) => ({ town: loudness(pos.y - land(pos.x, pos.z), 15, 700) }),
    sense: (pos) => earthAir(place.climate, pos.y),
  };
}

class Opened {
  land: Float32Array<ArrayBuffer>[] | null = null;
  readonly landmarks: { name: string; pos: THREE.Vector3; from: THREE.Vector3 }[] = [];
  private readonly place: CityPlace;
  private readonly base: string;
  private readonly group: THREE.Group;
  private readonly plan: Plan;
  private readonly worker: Worker;
  private readonly view = new ViewWedge();
  private readonly tiles = new Map<string, Tile>();
  private readonly arrived: { x: number; z: number; parts: TileParts }[] = [];
  private readonly standing: Standing[] = [];
  private readonly tallBlocks: { x: number; z: number; blocks: Blocks }[] = [];
  private readonly decks = new Map<string, Blocks>(); // 高架の路面
  private pictures = 0; // 読み込みを終えた画像の数
  private tall: TallParts | null = null;
  private raised = false;
  private cx = NaN; // 前に区画を頼んだときの、カメラのいた区画
  private cz = NaN;
  private lead = [0, 0]; // 飛んでいく先までのずれ
  private readonly needed: number; // 降りる場所のまわりにある区画の数

  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly colours = new THREE.Scene();
  private readonly shades = new THREE.Scene();
  private readonly map: GroundMap;
  private readonly paints: PaintMaterials;
  private readonly treeShade: THREE.ShaderMaterial;
  private readonly near: THREE.ShaderMaterial;
  private readonly far: THREE.ShaderMaterial;
  private readonly pool: THREE.ShaderMaterial;
  private readonly sky: THREE.Mesh;
  private readonly baseMesh: THREE.Mesh;
  private ground: CityGround | null = null;
  private greenery: Greenery;
  private readonly textures: THREE.Texture[] = [];

  constructor(renderer: THREE.WebGLRenderer, place: CityPlace, shared: SharedUniforms, group: THREE.Group, sun: THREE.Vector3, base: string, plan: Plan) {
    this.place = place;
    this.base = base;
    this.group = group;
    this.plan = plan;
    this.needed = this.lacking();
    const picture = (name: string, format: THREE.PixelFormat) => ({ value: this.picture(base + name, format) });
    this.uniforms = {
      uTime: shared.uTime,
      uSun: { value: sun },
      uSunlight: { value: new THREE.Vector3(...place.sunlight) },
      uScreens: { value: new THREE.Vector3(...(place.screens ?? [0, 0, 1])) },
      uClock: shared.uTime,
      uMurk: { value: new THREE.Vector3(...place.murk) },
      uNoise: { value: bakedNoise() },
      uNoise2: { value: bakedNoise() },
      uPicture0: picture('ground0.webp', THREE.RGBAFormat),
      uPicture1: picture('ground1.webp', THREE.RGBAFormat),
      uPicture2: picture('ground2.webp', THREE.RGBAFormat),
      uCover: picture('cover.webp', THREE.RGFormat),
      uCoverWide: { value: null },
      uTreesEnd: { value: 1 }, // 木を描くのをやめる距離
      uLand0: { value: null },
      uLand1: { value: null },
      uLand2: { value: null },
    };
    this.map = createGroundMap(renderer, { colours: this.colours, shades: this.shades, choose: (rect, level) => this.choose(rect, level) }, plan.sheet, plan.sheets);
    Object.assign(this.uniforms, this.map.uniforms);
    const mapGlsl = groundMapGlsl(plan.sheets, plan.sheet, plan.sheet > 1024);
    const flat = Math.hypot(sun.x, sun.z);
    this.map.frame.uShadow = { value: new THREE.Vector4(-sun.x / flat, -sun.z / flat, flat / sun.y, 0) };
    this.paints = createPaintMaterials(this.map.frame, this.uniforms, pictureGlsl(place.name), place.name);
    this.treeShade = this.paints.tree;
    this.near = createSolidMaterial(this.uniforms, mapGlsl, place.name, { value: new THREE.Vector2(plan.tiles - 420, plan.tiles - 60) });
    this.far = createSolidMaterial(this.uniforms, mapGlsl, place.name, { value: new THREE.Vector2(TALL_REACH - 900, TALL_REACH) });
    this.pool = createPoolMaterial(this.uniforms, mapGlsl);
    this.greenery = createGreenery(this.uniforms, mapGlsl, plan.sheets, place.name);
    this.sky = createCitySky(this.uniforms);
    this.sky.renderOrder = 2;
    this.baseMesh = new THREE.Mesh(QUAD, this.paints.base);
    this.baseMesh.frustumCulled = false;
    this.colours.add(this.baseMesh);
    group.add(this.sky, this.greenery.group);
    this.mapGlsl = mapGlsl;

    this.worker = new Worker(new URL('./city.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }: MessageEvent<Delivery>) => {
      if ('land' in data) this.receiveLand(data.land);
      else if ('tall' in data) this.tall = data.tall;
      else this.arrived.push({ x: data.tile[0], z: data.tile[1], parts: data.parts });
    };
    this.worker.postMessage({ base, name: place.name } satisfies Opening);
  }
  private readonly mapGlsl: string;

  private picture(url: string, format: THREE.PixelFormat): THREE.Texture {
    const texture = new THREE.Texture();
    texture.format = format;
    texture.flipY = false;
    texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
    texture.anisotropy = 4;
    this.textures.push(texture);
    void this.fetchImage(url, texture);
    return texture;
  }

  private async fetchImage(url: string, texture: THREE.Texture): Promise<void> {
    for (;;) {
      try {
        const reply = await fetch(url);
        if (reply.ok) {
          texture.image = await createImageBitmap(await reply.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
          texture.needsUpdate = true;
          if (++this.pictures > PICTURES) this.map.spoil({ x0: -Infinity, z0: -Infinity, x1: Infinity, z1: Infinity }); // 後から届いた物で塗り直す
          return;
        }
      } catch (error) {
        console.warn('街の画像を読み込めませんでした', error);
      }
      if (this.closed) return;
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
  private closed = false;

  private receiveLand(land: Float32Array<ArrayBuffer>[]): void {
    this.land = land;
    const textures = landTextures(land);
    textures.forEach((texture, i) => { this.uniforms[`uLand${i}`].value = texture; });
    this.textures.push(...textures);
    this.ground = createCityGround(this.uniforms, this.mapGlsl, this.plan.sheets, this.place.name);
    this.group.add(this.ground.mesh);
    for (const { name, at, from } of this.place.sights) {
      const [x, y, z] = at;
      const [dx, up, dz] = from;
      this.landmarks.push({
        name,
        pos: new THREE.Vector3(x, landAt(land, x, z) + y, z),
        from: new THREE.Vector3(x + dx, landAt(land, x + dx, z + dz) + up, z + dz),
      });
    }
  }

  // 降りる場所のまわりがそろったか
  get ready(): boolean {
    return this.land !== null && this.raised && this.pictures >= PICTURES && this.lacking() === 0;
  }

  get progress(): number {
    const start = Number(this.land !== null) + Number(this.raised) + this.pictures;
    return (start + (this.land ? 3 * (1 - this.lacking() / this.needed) : 0)) / (PICTURES + 5);
  }

  // 降りる場所のまわりで、まだそろっていない区画の数
  private lacking(): number {
    const [x, , z] = this.place.start.at;
    return this.wanted(x, z, Math.min(1500, this.plan.tiles)).length;
  }

  get busy(): boolean {
    return this.arrived.length > 0 || !this.map.settled || (!Number.isNaN(this.cx) && this.wanted(this.cx * 250 + 125, this.cz * 250 + 125, this.plan.tiles - 180).length > 0);
  }

  // 降りる前から、着く場所のまわりを作り進める
  prepare(): void {
    if (this.group.visible) return;
    const [x, , z] = this.place.start.at;
    this.build(x, z, 1);
  }

  private build(x: number, z: number, pace: number): void {
    if (this.tall) this.raise(this.tall);
    if (!this.land) return;
    const [cx, cz] = [Math.floor(x / 250), Math.floor(z / 250)];
    if (cx !== this.cx || cz !== this.cz) {
      const [dx, dz] = [cx - this.cx, cz - this.cz];
      const d = Math.hypot(dx, dz);
      this.lead = d < 8 ? [(AHEAD * dx) / d, (AHEAD * dz) / d] : [0, 0]; // 遠くへ一気に移ったときは、まわりから
      this.cx = cx;
      this.cz = cz;
      if (Math.max(Math.abs(x), Math.abs(z)) > OUTSKIRTS) this.uniforms.uCoverWide.value ??= this.picture(`${this.base}cover-wide.webp`, THREE.RGFormat);
      this.drop(x, z);
      this.ask(x, z);
    }
    for (let i = 0; i < pace && this.arrived.length; i++) {
      const { x: tx, z: tz, parts } = this.arrived.shift()!;
      if (!this.tiles.has(`${tx},${tz}`)) this.add(tx, tz, parts);
    }
  }

  private wanted(x: number, z: number, reach: number): [number, number][] {
    const [cx, cz] = [Math.floor(x / TILE), Math.floor(z / TILE)];
    const n = Math.ceil(reach / TILE);
    const list: [number, number][] = [];
    for (let j = cz - n; j <= cz + n; j++) {
      for (let i = cx - n; i <= cx + n; i++) {
        const d = Math.hypot(Math.max(i * TILE - x, x - (i + 1) * TILE, 0), Math.max(j * TILE - z, z - (j + 1) * TILE, 0));
        if (d < reach && !this.tiles.has(`${i},${j}`)) list.push([i, j]);
      }
    }
    return list;
  }

  private ask(x: number, z: number): void {
    const waiting = new Set(this.arrived.map((a) => `${a.x},${a.z}`));
    const late = ([i, j]: [number, number]) => Math.hypot((i + 0.5) * TILE - x - this.lead[0], (j + 0.5) * TILE - z - this.lead[1]);
    const want = this.wanted(x, z, this.plan.tiles).filter(([i, j]) => !waiting.has(`${i},${j}`)).sort((a, b) => late(a) - late(b));
    this.worker.postMessage({ want } satisfies Wanted);
  }

  // 遠ざかった区画を片付ける
  private drop(x: number, z: number): void {
    for (const [key, tile] of this.tiles) {
      const d = Math.hypot(Math.max(tile.x * TILE - x, x - (tile.x + 1) * TILE, 0), Math.max(tile.z * TILE - z, z - (tile.z + 1) * TILE, 0));
      if (d > this.plan.tiles + 500) {
        this.discard(tile);
        this.tiles.delete(key);
      }
    }
  }

  private discard(tile: Tile): void {
    this.group.remove(tile.group);
    this.colours.remove(...tile.colours);
    this.shades.remove(...tile.shades);
    this.greenery.clear(tile.x, tile.z);
    for (const mesh of [...(tile.group.children as THREE.Mesh[]), ...tile.colours, ...tile.shades]) mesh.geometry.dispose();
  }

  private add(tx: number, tz: number, parts: TileParts): void {
    const [x, z] = [(tx + 0.5) * TILE, (tz + 0.5) * TILE];
    const set = (mesh: THREE.Mesh) => {
      mesh.position.set(x, 0, z);
      mesh.updateMatrixWorld();
      mesh.matrixAutoUpdate = false;
      return mesh;
    };
    const { paints } = this;
    const group = new THREE.Group();
    const solid = set(new THREE.Mesh(solidGeometry(parts.solid, TILE / 2), this.near));
    group.add(solid);
    if (parts.pools.index.length) {
      const pools = set(new THREE.Mesh(fillGeometry(parts.pools, 0, parts.pools.index.length), this.pool));
      pools.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), TILE * 0.72);
      group.add(pools);
    }
    this.group.add(group);

    const colours: THREE.Mesh[] = [];
    const paint = (order: number, geometry: THREE.BufferGeometry, material: THREE.Material) => {
      const mesh = set(new THREE.Mesh(geometry, material));
      mesh.renderOrder = order;
      mesh.frustumCulled = false;
      colours.push(mesh);
    };
    paint(1, squareGeometry(), paints.tile);
    if (parts.plots.split) paint(2, fillGeometry(parts.plots, 0, parts.plots.split), paints.plot);
    if (parts.pools.index.length) paint(3, fillGeometry(parts.pools, 0, parts.pools.index.length), paints.pool);
    if (parts.plots.index.length > parts.plots.split) paint(4, fillGeometry(parts.plots, parts.plots.split, parts.plots.index.length), paints.pier);
    if (parts.roads.length) {
      const roads = roadGeometry(parts.roads);
      paint(5, roads, paints.walk);
      paint(6, roads, paints.road);
      paint(7, roads, paints.mark);
    }
    this.colours.add(...colours);

    const shades = [shadeMesh(solid.geometry, paints.shade)].map(set);
    if (parts.trees.length) shades.push(set(treeShadeMesh(parts.trees, this.treeShade)));
    this.shades.add(...shades);
    this.tiles.set(`${tx},${tz}`, { x: tx, z: tz, group, solid, parts, blocks: new Blocks(parts.blocks), colours, shades });
    this.greenery.plant(tx, tz, parts.trees);
    this.map.spoil({ x0: tx * TILE - 45, z0: tz * TILE - 45, x1: (tx + 1) * TILE + 45, z1: (tz + 1) * TILE + 45 });
  }

  // 高い建物・橋・塔
  private raise({ blocks, decks, tops }: TallParts): void {
    this.tall = null;
    const put = (x: number, z: number, half: number, solid: TallParts['decks'][number]['solid'], deck: boolean) => {
      const mesh = new THREE.Mesh(solidGeometry(solid, half), this.far);
      const shade = shadeMesh(mesh.geometry, this.paints.shade);
      for (const m of [mesh, shade]) {
        m.position.set(x, 0, z);
        m.updateMatrixWorld();
        m.matrixAutoUpdate = false;
      }
      this.group.add(mesh);
      this.shades.add(shade);
      this.standing.push({ mesh, shade, x, z, half, high: mesh.geometry.boundingSphere!.center.y * 2, ends: solid.ends, main: solid.main, deck });
    };
    for (const { x, z, solid, blocks: data } of blocks) {
      put((x + 0.5) * BLOCK, (z + 0.5) * BLOCK, BLOCK / 2, solid, false);
      this.tallBlocks.push({ x, z, blocks: new Blocks(data) });
    }
    for (const { x, z, blocks: data } of tops) this.decks.set(`${x},${z}`, new Blocks(data));
    for (const { x, z, solid } of decks) put((x + 0.5) * BLOCK, (z + 0.5) * BLOCK, BLOCK / 2, solid, true);
    for (const { x, z, reach, build } of TOWERS[this.place.name]) put(x, z, reach, build(landAt(this.land!, x, z)).solid, false);
    this.raised = true;
  }

  // 地面の絵に、範囲 rect にかかる物だけを描く
  private choose(rect: Rect, level: number): void {
    const { x: sx, y: sz, z: slope } = this.map.frame.uShadow.value as THREE.Vector4;
    const hits = (x: number, z: number, half: number, high: number): boolean => {
      const [ox, oz] = [sx * slope * high, sz * slope * high];
      return x - half + Math.min(0, ox) < rect.x1 && x + half + Math.max(0, ox) > rect.x0 && z - half + Math.min(0, oz) < rect.z1 && z + half + Math.max(0, oz) > rect.z0;
    };
    for (const tile of this.tiles.values()) {
      const [x, z] = [(tile.x + 0.5) * TILE, (tile.z + 0.5) * TILE];
      const seen = hits(x, z, TILE / 2 + 8, 0);
      for (const mesh of tile.colours) mesh.visible = seen && !(level > 1 && mesh.material === this.paints.mark);
      const shaded = hits(x, z, TILE / 2 + 12, 32);
      for (const mesh of tile.shades) mesh.visible = shaded;
    }
    for (const s of this.standing) s.shade.visible = hits(s.x, s.z, s.half + 10, s.high);
  }

  follow(camera: THREE.PerspectiveCamera, detail: Detail): void {
    const { x, z } = camera.position;
    this.build(x, z, 1);
    this.view.update(camera, detail !== 'full');
    this.sky.position.copy(camera.position);
    if (!this.land) return;
    this.map.follow(camera.position, false);
    this.ground?.follow(camera, this.view);
    this.greenery.follow(camera.position, this.view, detail);

    const { whole, half, decks } = this.plan;
    for (const tile of this.tiles.values()) {
      const d = Math.hypot(Math.max(tile.x * TILE - x, x - (tile.x + 1) * TILE, 0), Math.max(tile.z * TILE - z, z - (tile.z + 1) * TILE, 0));
      const { solid } = tile.parts;
      tile.solid.geometry.setDrawRange(0, d < whole * 0.5 ? Infinity : d < whole ? solid.main : d < half ? solid.ends[0] : solid.ends[1]);
    }
    for (const s of this.standing) {
      const d = Math.hypot(Math.max(Math.abs(s.x - x) - s.half, 0), Math.max(Math.abs(s.z - z) - s.half, 0));
      s.mesh.visible = d < (s.deck ? decks : TALL_REACH);
      if (s.ends.length) {
        const step = d < 3500 ? 0 : d < 6000 ? 0 : d < 9000 ? 1 : 2;
        s.mesh.geometry.setDrawRange(0, d < whole ? Infinity : d < 3500 ? s.main : s.ends[step]);
      }
    }
  }

  // y より下にある、いちばん高い屋根の標高
  roofBelow(x: number, z: number, y: number): number {
    let top = -Infinity;
    this.around(x, z, 0, (blocks, px, pz) => {
      blocks.near(px, pz, 0, (b) => {
        const roof = blocks.data.high[b];
        if (roof > top && roof < y + HOP && blocks.inside(b, px, pz)) top = roof;
      });
    });
    const [i, j] = [Math.floor(x / BLOCK), Math.floor(z / BLOCK)];
    const decks = this.decks.get(`${i},${j}`);
    decks?.near(x - i * BLOCK, z - j * BLOCK, 0, (b) => {
      const road = decks.data.high[b];
      if (road > top && road < y + DECK_HOP && decks.inside(b, x - i * BLOCK, z - j * BLOCK)) top = road;
    });
    return top;
  }

  keepOffWalls(pos: THREE.Vector3): void {
    for (let round = 0; round < 3; round++) {
      let moved = false;
      this.around(pos.x, pos.z, WALL_GAP, (blocks, px, pz, ox, oz) => {
        const push = blocks.push(px, pz, pos.y, HOP, WALL_GAP);
        if (!push) return;
        pos.x = push[0] + ox;
        pos.z = push[1] + oz;
        moved = true;
      });
      if (!moved) break;
    }
    for (const tower of TOWERS[this.place.name]) {
      const up = pos.y - landAt(this.land!, tower.x, tower.z);
      const [dx, dz] = [pos.x - tower.x, pos.z - tower.z];
      const d = Math.hypot(dx, dz);
      const r = tower.wide(up) + WALL_GAP;
      if (d < r && r > WALL_GAP) {
        pos.x = tower.x + (dx / (d || 1)) * r;
        pos.z = tower.z + (dz / (d || 1)) * r;
      }
    }
  }

  // (x, z) の近くにある建物の一覧を、順に渡す。座標は、一覧ごとの角から測ったものにする
  private around(x: number, z: number, reach: number, visit: (blocks: Blocks, x: number, z: number, ox: number, oz: number) => void): void {
    for (let j = Math.floor((z - reach) / TILE); j <= Math.floor((z + reach) / TILE); j++) {
      for (let i = Math.floor((x - reach) / TILE); i <= Math.floor((x + reach) / TILE); i++) {
        const tile = this.tiles.get(`${i},${j}`);
        if (tile) visit(tile.blocks, x - i * TILE, z - j * TILE, i * TILE, j * TILE);
      }
    }
    for (const { x: i, z: j, blocks } of this.tallBlocks) {
      if (x + reach < i * BLOCK || x - reach > (i + 1) * BLOCK || z + reach < j * BLOCK || z - reach > (j + 1) * BLOCK) continue;
      visit(blocks, x - i * BLOCK, z - j * BLOCK, i * BLOCK, j * BLOCK);
    }
  }

  close(): void {
    this.closed = true;
    this.worker.terminate();
    for (const tile of this.tiles.values()) this.discard(tile);
    for (const { mesh } of this.standing) mesh.geometry.dispose();
    this.map.dispose();
    this.greenery.dispose();
    this.ground?.mesh.geometry.dispose();
    for (const texture of this.textures) texture.dispose();
    for (const material of [...Object.values(this.paints), this.near, this.far, this.pool, this.sky.material as THREE.Material]) material.dispose();
    this.sky.geometry.dispose();
    this.group.clear();
  }
}

function fillGeometry({ place, index }: Fill, from: number, to: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(place, 4));
  geometry.setIndex(new THREE.BufferAttribute(index.subarray(from, to), 1));
  return geometry;
}

function squareGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const h = TILE / 2;
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-h, -h, 0, h, -h, 0, h, h, 0, -h, h, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

const STRIP = new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3);
const STRIP_INDEX = new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1);

function roadGeometry(roads: Int16Array): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', STRIP);
  geometry.setIndex(STRIP_INDEX);
  const buffer = new THREE.InstancedInterleavedBuffer(roads, 8);
  geometry.setAttribute('ends', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
  geometry.setAttribute('facts', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
  geometry.instanceCount = roads.length / 8;
  return geometry;
}

// 建物の形を、影の絵のために3通りに描く
function shadeMesh(source: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.InstancedBufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute);
  geometry.setIndex(source.index);
  geometry.instanceCount = 3;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

function treeShadeMesh(trees: Int16Array, material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', STRIP);
  geometry.setIndex(STRIP_INDEX);
  geometry.setAttribute('tree', new THREE.InstancedBufferAttribute(trees, 4));
  geometry.instanceCount = trees.length / 4;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}
