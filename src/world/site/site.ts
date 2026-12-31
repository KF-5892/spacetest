import * as THREE from 'three';
import { marsAir, mercuryGround, MOON_HPA, moonGround, venusAir, VIKING_FLOOR } from '../../atmosphere';
import type { Outside } from '../../atmosphere';
import type { Charted, Layer, Legend, Readout, Sample, Spot, Views } from '../charted';
import { createEarth, spinFacing } from '../globe';
import type { Globe } from '../globe';
import { HEIGHT_COLORS, heightRamp } from '../mapped';
import type { MappedGlobe } from '../mapped';
import type { SharedUniforms } from '../planets';
import { ViewWedge } from '../scatter';
import type { Detail, Landmark, Pose, Surface } from '../surface';
import { createAirSky } from './air';
import type { Air } from './air';
import { createGround, SLOPE_COLORS, STEEPEST } from './ground';
import type { Ground, GroundPlan } from './ground';
import { bend, Plane, unbend } from './plane';
import type { SiteBody, SitePlace } from './places';
import { EDGE, Relief } from './relief';
import type { SiteInfo } from './relief';

// ============================================================
// 実際の地形に降りて飛ぶ地表(FR-74)。探査機の写真と標高のデータを、降りる前に取り寄せる
//  - 座標は、データの中心に接する平面で、x が東、z が南(m)。y は、その天体の標高の基準からの高さ
//  - 大きさも高さも、実際のまま。高く昇るほど速く飛び、数百 km先まで行ける
//  - 日ざしの向きは、写真に写っているもの。宇宙から見たときの、その場所の時刻とは関係がない
// ============================================================

interface Look {
  radius: number;  // 標高の基準の球の半径(m)。データを作った tools/planets/window.py と同じ
  ceiling: number; // 地面からこれより高く昇ったら、宇宙へ戻る(m)
  cell: number;    // いちばん細かい格子の間隔(m)
  bright: number;  // 明るさの倍率。宇宙から見た地図(mapped.ts)とそろえる
  color: THREE.Vector3Tuple; // 白黒の写真に付ける色。色合いの画像がある天体では、使わない
  map: 'look' | 'radar';     // 写真のない所に使う、宇宙から見た地図
  air: (Air & { sunSize: number }) | null; // sunSize は、太陽の見かけの半径(ラジアン)
  credit: string;
  // y は機体の標高(m)。light は、真下の地面の、日の当たる割合と、地面に対する太陽の高さの正弦
  sense(y: number, spot: Spot, light: () => [sunlit: number, slant: number]): Outside;
}

// 高さとともに、下の色から上の色へ移る
function fade(low: THREE.Vector3Tuple, high: THREE.Vector3Tuple, top: number): Air['haze'] {
  const above = new THREE.Vector3(...high);
  return (y, out) => out.fromArray(low).lerp(above, THREE.MathUtils.smoothstep(y, 0, top));
}

// 空気のない天体では、地面の温度を出す
const bare = (zone: 'moon' | 'mercury', celsius: (spot: Spot, sunlit: number, slant: number) => number): Look['sense'] => (_, spot, light) => {
  const [sunlit, slant] = light();
  return { zone, celsius: celsius(spot, sunlit, slant), hpa: MOON_HPA, when: sunlit * slant > 0 ? '日なた' : '日かげ' };
};

const LOOKS: Record<SiteBody, Look> = {
  mars: {
    radius: 3396190, ceiling: 40000, cell: 4, bright: 1, color: [1, 1, 1], map: 'look',
    air: { thick: 0.3 / 11000, scale: 11000, veil: 0.3, cover: 0, sun: true, sunSize: 0.00305, haze: fade([0.62, 0.42, 0.25], [0.55, 0.43, 0.32], 30000) },
    credit: '写真と標高: NASA/JPL/アリゾナ大学、NASA/JPL/MSSS、ESA/DLR/FU Berlin、USGS',
    sense: (y) => marsAir(y / 1000 - VIKING_FLOOR),
  },
  moon: {
    radius: 1737400, ceiling: 40000, cell: 4, bright: 0.85, color: [1, 1, 1], map: 'look', air: null,
    credit: '写真と標高: NASA/GSFC/アリゾナ州立大学、JAXA/SELENE、USGS',
    sense: bare('moon', ({ lat }, sunlit, slant) => moonGround(sunlit, slant, Math.abs(lat) > 80)),
  },
  mercury: {
    radius: 2439400, ceiling: 160000, cell: 128, bright: 0.85, color: [1, 1, 1], map: 'look', air: null,
    credit: '写真と標高: NASA/ジョンズ・ホプキンズ大学応用物理研究所/ワシントン・カーネギー協会、USGS',
    sense: bare('mercury', ({ lon }, sunlit, slant) => mercuryGround(lon, sunlit, slant)),
  },
  venus: {
    radius: 6051000, ceiling: 38000, cell: 256, bright: 0.8, color: [1, 0.61, 0.29], map: 'radar',
    air: { thick: 0.16 / 16000, scale: 16000, veil: 0.15, cover: 4, sun: false, sunSize: 0, haze: fade([0.55, 0.26, 0.07], [0.85, 0.5, 0.2], 45000) },
    credit: 'レーダーの写真と標高: NASA/JPL、USGS',
    sense: (y) => venusAir(y / 1000),
  },
};

const PLANS: Record<Detail, GroundPlan> = {
  full: { half: 92, window: 192, fine: 80 },
  coarse: { half: 60, window: 128, fine: 52 },
  lite: { half: 60, window: 128, fine: 52 },
};

const NEAREST = 30;   // 地面には、写真の1画素の、この倍の距離まで近づける
const SPREAD = 0.01;  // 中心から離れるほど写真が粗くなるので、近づける距離も、中心からの距離のこの割合まで広げる
const POLAR = 80;     // 緯度がこれより高い場所では、経緯線を、極からの距離と向きで引く
const EARTH_SIZE = 0.0332; // 月から見た地球の、見かけの直径(ラジアン)
const SETTLE = 2.5;   // 標高の色の範囲が替わる速さ
const RETRY = 3000;
const LINES = [10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001]; // 経緯線の間隔(度)

const { clamp, degToRad, radToDeg } = THREE.MathUtils;
const UP = new THREE.Vector3(0, 1, 0);
let earth: Globe | null = null; // 月の空に出す地球。どの場所でも同じ物を使う

const SLOPE_LEGEND: Legend = {
  low: 0, high: STEEPEST, unit: '°', ticks: [0, 15, 30, 45],
  colors: SLOPE_COLORS.map((color, i) => [(STEEPEST * i) / (SLOPE_COLORS.length - 1), color] as const),
  value: ({ slope }) => slope ?? null,
};

// 1・2・5のどれかに10の累乗を掛けた、value に近い値
function nice(value: number): number {
  const base = 10 ** Math.floor(Math.log10(value));
  const off = (n: number) => Math.abs(Math.log((n * base) / value));
  return base * [1, 2, 5, 10].reduce((best, n) => (off(n) < off(best) ? n : best));
}

export function createSite(renderer: THREE.WebGLRenderer, place: SitePlace, globe: () => MappedGlobe | undefined, shared: SharedUniforms, detail: () => Detail): Surface {
  const group = new THREE.Group();
  group.visible = false;
  const look = LOOKS[place.body];
  const plane = new Plane(place.centre, look.radius);
  let open: Opened | null = null;
  const land = (x: number, z: number): number => open?.relief?.at(x, z) ?? 0;
  const point = ([x, up, z]: readonly number[]) => new THREE.Vector3(x, land(x, z) + up, z);

  return {
    id: place.id,
    kind: place.body,
    label: place.label,
    credit: look.credit,
    group,
    get sunDir() {
      return look.air ? null : open?.sun ?? null;
    },
    sea: false,
    wide: true,
    ceiling: look.ceiling,
    cruise: 300,
    get range() {
      return open?.range ?? [1, 1e6];
    },
    get landmarks() {
      return open?.landmarks ?? [];
    },
    get chart() {
      return open?.ground ? open : null;
    },
    get ready() {
      return open !== null && open.ground !== null;
    },
    get progress() {
      return open?.progress ?? 0;
    },
    prepare() {
      const map = globe();
      if (!open && map) open = new Opened(renderer, place, look, plane, map, shared, group, PLANS[detail()]);
      open?.prepare();
    },
    close() {
      open?.close();
      open = null;
    },
    heightAt: land,
    clearance: (x, z) => open?.clearance(x, z) ?? 0,
    drawn: (pos, eye, out) => open?.drawn(pos, eye, out) ?? out.copy(pos),
    strayed: (pos) => open?.strayed(pos) ?? false,
    over: ({ x, z }) => plane.degrees(x, z),
    locate: (spot) => plane.at(spot),
    overlook: (spot, size, from) => open?.overlook(spot, size, from) ?? null,
    wrap: () => {},
    keepOffWalls: () => {},
    spawn: (): Pose => ({ pos: point(place.start.at), look: point(place.start.look) }),
    follow(camera) {
      open?.follow(camera);
    },
    hear: () => ({}),
    sense: (pos) => look.sense(pos.y, plane.degrees(pos.x, pos.z), () => open?.light(pos.x, pos.z) ?? [1, 1]),
  };
}

// 取り寄せて開いた地形。降りる前に作り、使い終わったら手放す
class Opened implements Charted {
  readonly unit = 0.001;
  readonly layers = ['look', 'height', 'slope'] as const;
  readonly views: readonly (keyof Views)[] = ['names', 'grid'];
  layer: Layer = 'look';
  grid = false;
  relief: Relief | null = null;
  ground: Ground | null = null;
  range: [near: number, far: number] = [1, 1e6];
  readonly landmarks: Landmark[] = [];
  readonly sun = new THREE.Vector3(0, 1, 0);

  private info: SiteInfo | null = null;
  private readonly base: string;
  private readonly photos: THREE.Texture[] = [];
  private readonly waiting: { texture: THREE.Texture; i: number }[] = []; // 届いて、まだGPUへ送っていない写真
  private tint: THREE.Texture | null = null;
  private readonly ramp = heightRamp();
  private sky: ReturnType<typeof createAirSky> | null = null;
  private readonly earthWay = new THREE.Vector3();
  private done = 0; // 済んだ手順の数と、すべての手順の数
  private steps = 12;
  private closed = false;

  private wide = 0;   // 用意してある範囲の、中心から端まで(m)
  private least = 0;  // 中心で、地面に近づける距離(m)
  private high = 0;   // その範囲の、いちばん高い所と低い所
  private low = 0;
  private reach = 0;  // 見える果てまでの距離
  private last = 0;
  private readonly view = new ViewWedge();
  private readonly spot = new THREE.Vector3();
  private readonly way = new THREE.Vector3();
  private readonly shades: { low: number; high: number; step: number }[] = []; // それぞれの正方形での、標高の色の範囲と、等高線の間隔
  private shade = -1; // いま使っている番号
  private readonly legends: { height: Legend[]; slope: Legend } = { height: [], slope: SLOPE_LEGEND };

  constructor(
    private readonly renderer: THREE.WebGLRenderer, private readonly place: SitePlace, private readonly look: Look, private readonly plane: Plane,
    private readonly globe: MappedGlobe, private readonly shared: SharedUniforms, private readonly group: THREE.Group, private readonly plan: GroundPlan,
  ) {
    this.base = `${import.meta.env.BASE_URL}planets/sites/${place.id}/`;
    globe.request(true); // 標高の升目を、範囲の外で使う
    void this.load();
  }

  get kind() {
    return this.place.body;
  }

  // ---- 用意 ----

  // 届くまで、くり返し取り寄せる。途中で閉じたら null
  private async get(name: string): Promise<Response | null> {
    while (!this.closed) {
      try {
        const reply = await fetch(this.base + name);
        if (reply.ok) return reply;
        throw new Error(`${name}: ${reply.status}`);
      } catch (error) {
        console.warn('地形のデータを読み込めませんでした', error);
        await new Promise((next) => setTimeout(next, RETRY));
      }
    }
    return null;
  }

  private async load(): Promise<void> {
    const { place, plan } = this;
    const info: SiteInfo | undefined = await (await this.get('site.json'))?.json();
    if (!info) return;
    this.info = info;
    this.steps = 2 + 2 * info.levels.length;
    const heights = this.get('height.bin');
    const photos = info.levels.map((_, i) => this.get(`${i}.webp`).then((reply) => reply?.blob()));
    if (place.body !== 'venus') { // 金星の写真は、電波で写したもので、色がない
      this.tint = await this.decode(await (await this.get('tint.webp'))?.blob(), THREE.RGBAFormat);
      if (!this.tint) return;
      this.tint.generateMipmaps = false;
      this.tint.minFilter = THREE.LinearFilter;
    }
    const packed = (await heights)?.body;
    if (!packed || this.closed) return;
    this.done++;
    this.relief = await Relief.read(info, packed, (x, z) => {
      const { lat, lon } = this.plane.degrees(x, z);
      return this.globe.heightAt(lat, lon) ?? 0;
    });
    this.done++;
    // 写真は、すべて一度に開くと場所を取りすぎるので、1枚ずつ
    for (const [i, photo] of photos.entries()) {
      const texture = await this.decode(await photo, THREE.RedFormat, plan === PLANS.full ? undefined : info.levels[i].photo / 2);
      if (!texture) return;
      this.done++;
      this.waiting.push({ texture, i });
      while (this.waiting.length > 1 && !this.closed) await new Promise((next) => setTimeout(next, 30));
    }
  }

  private async decode(blob: Blob | undefined, format: THREE.PixelFormat, size?: number): Promise<THREE.Texture | null> {
    if (!blob || this.closed) return null;
    const image = await createImageBitmap(blob, {
      colorSpaceConversion: 'none', premultiplyAlpha: 'none', ...(size ? { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' as const } : {}),
    });
    if (this.closed) {
      image.close();
      return null;
    }
    const texture = new THREE.Texture(image);
    texture.format = format;
    texture.flipY = false;
    texture.unpackAlignment = 1;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    texture.onUpdate = () => image.close(); // GPUへ送ったら、元の画像は手放す
    return texture;
  }

  get progress(): number {
    return Math.min(0.99, this.done / this.steps);
  }

  // 降りるまで、毎コマ呼ばれる。写真を1枚ずつGPUへ送り、そろったら地面を作る
  prepare(): void {
    if (this.ground) return;
    const next = this.waiting.shift();
    if (next) {
      this.renderer.initTexture(next.texture);
      this.photos[next.i] = next.texture;
      this.done++;
    }
    const world = this.globe.sheet(this.look.map);
    const { info, relief } = this;
    if (info && relief && world && this.photos.filter(Boolean).length === info.levels.length && this.globe.heightAt(0, 0) !== null) this.build(info, relief, world);
  }

  private build(info: SiteInfo, relief: Relief, world: THREE.Texture): void {
    const { look, plane, place, group } = this;
    const { levels } = relief;
    const finest = info.levels[info.levels.length - 1];
    this.wide = levels[0].half;
    this.least = (NEAREST * 2000 * finest.half) / finest.photo;
    this.high = Math.max(...levels.map(({ high }) => high));
    this.low = Math.min(...levels.map(({ low }) => low));
    const [azimuth, height] = info.sun.map(degToRad);
    this.sun.set(Math.sin(azimuth) * Math.cos(height), Math.sin(height), -Math.cos(azimuth) * Math.cos(height));
    const [lat, lon] = info.centre.map(degToRad);
    const { air } = look;
    const uniforms: Record<string, THREE.IUniform> = {
      uRadius: { value: look.radius },
      uSun: { value: this.sun },
      uSunSize: { value: air?.sunSize ?? 0 },
      uThick: { value: air?.thick ?? 0 },
      uScale: { value: air?.scale ?? 1 },
      uVeil: { value: air?.veil ?? 0 },
      uCover: { value: air?.cover ?? 0 },
      uHaze: { value: new THREE.Vector3() },
      uWorld: { value: world },
      uTint: { value: this.tint },
      uRamp: { value: this.ramp },
      uCentre: { value: new THREE.Vector4(Math.sin(lat), Math.cos(lat), lon, this.tint ? 1 : 0) },
      uTone: { value: new THREE.Vector3(...look.color).multiplyScalar(info.top) },
      uBright: { value: look.bright },
      uGrid: { value: 0 },
      uLines: { value: new THREE.Vector4() },
      uLat: { value: [new THREE.Vector3(), new THREE.Vector3()] },
      uLon: { value: [new THREE.Vector3(), new THREE.Vector3()] },
      uPole: { value: new THREE.Vector4() },
    };
    this.ground = createGround({ relief, photos: this.photos, plan: this.plan, cell: look.cell, far: this.horizon(look.ceiling + this.high), air: air !== null, uniforms });
    group.add(this.ground.mesh);
    if (air) group.add(this.sky = createAirSky(uniforms, air.sun));
    if (place.body === 'moon') this.raiseEarth(lat, lon);
    for (const { name, at, from: [dx, up, dz] } of place.sights) {
      const { x, z } = plane.at({ lat: at[0], lon: at[1] });
      this.landmarks.push({ name, pos: new THREE.Vector3(x, relief.at(x, z), z), from: new THREE.Vector3(x + dx, relief.at(x + dx, z + dz) + up, z + dz) });
    }
    this.explain(relief);
    const [x, up, z] = place.start.at;
    this.settle(new THREE.Vector3(x, relief.at(x, z) + up, z), null); // 最初のコマで止まらないよう、まわりの高さを先に計算しておく
  }

  // 月の空の地球。月はいつも同じ面を向けているので、場所ごとに、いつも決まった向きに見える
  private raiseEarth(lat: number, lon: number): void {
    earth ??= createEarth(1, { uTime: this.shared.uTime, uLightDir: { value: new THREE.Vector3() } }, 0.5);
    earth.group.traverse((node) => {
      const light = ((node as THREE.Mesh).material as THREE.ShaderMaterial | undefined)?.uniforms?.uLightDir;
      if (light) light.value = this.sun;
    });
    this.earthWay.set(-Math.sin(lon), Math.cos(lat) * Math.cos(lon), Math.sin(lat) * Math.cos(lon));
    const turn = earth.group.quaternion.setFromUnitVectors(UP, new THREE.Vector3(0, Math.sin(lat), -Math.cos(lat))); // 地球の北も、月の北とほぼ同じ向き
    const seen = this.earthWay.clone().negate().applyQuaternion(turn.clone().invert());
    earth.spin.angle = spinFacing(135, Math.atan2(seen.z, seen.x));
    earth.update(0);
    this.group.add(earth.group);
  }

  private explain(relief: Relief): void {
    const [first, last] = [HEIGHT_COLORS[0][0], HEIGHT_COLORS[HEIGHT_COLORS.length - 1][0]];
    for (const level of relief.levels) {
      const step = nice((level.high - level.low) / 25);
      const [low, high] = [Math.floor(level.low / step) * step, Math.ceil(level.high / step) * step];
      this.shades.push({ low, high, step });
      const gap = nice((high - low) / 4);
      const ticks: number[] = [];
      for (let at = Math.ceil(low / gap); at * gap <= high; at++) ticks.push(Number(((at * gap) / 1000).toFixed(3)));
      this.legends.height.push({
        low: low / 1000, high: high / 1000, unit: 'km', ticks,
        colors: HEIGHT_COLORS.map(([at, color]) => [(low + ((high - low) * (at - first)) / (last - first)) / 1000, color] as const),
        value: ({ height }) => height && height / 1000,
        note: `等高線は ${step < 1000 ? `${step} m` : `${step / 1000} km`}ごと`,
      });
    }
  }

  // ---- 地図の道具 ----

  get legend(): Legend | null {
    return this.layer === 'height' ? this.legends.height[this.shade] ?? null : this.layer === 'slope' ? this.legends.slope : null;
  }

  get credit(): string {
    return this.look.credit;
  }

  nameOf(layer: Layer): string {
    return layer === 'look' ? this.place.look : layer === 'height' ? '標高' : '傾斜';
  }

  setLayer(layer: Layer): void {
    this.layer = layer;
    this.ground?.show(layer === 'height' || layer === 'slope' ? layer : 'photo');
  }

  request(): void {}

  find(spot: Spot, eye: THREE.Vector3, out: THREE.Vector3): number {
    const { x, z } = this.plane.at(spot);
    const far = Math.hypot(x - eye.x, z - eye.z);
    if (far > this.reach || Math.max(Math.abs(x), Math.abs(z)) > this.wide) return -1;
    bend(this.look.radius, eye, x, z, this.relief!.at(x, z, 1e-3 * far), out).add(eye);
    return 0.5;
  }

  // 見通す線の途中の何か所かで、線が地面の下に入るかを見る
  hides(at: THREE.Vector3, eye: THREE.Vector3): boolean {
    const way = this.way.copy(at).sub(eye);
    const slack = 0.002 * way.length();
    for (let share = 0.04; share < 0.97; share += share < 0.5 ? 0.04 : 0.025) {
      if (this.gap(eye, way, share, slack) < -slack) return true;
    }
    return false;
  }

  // eye から way * share だけ進んだ所の、地面からの高さ。spot に、平面での位置と標高を入れる
  private gap(eye: THREE.Vector3, way: THREE.Vector3, share: number, grain: number): number {
    const { spot } = this;
    unbend(this.look.radius, eye, spot.copy(way).multiplyScalar(share), spot);
    return spot.y - this.relief!.at(spot.x, spot.z, grain);
  }

  aim(eye: THREE.Vector3, way: THREE.Vector3): Readout | null {
    const { relief, info, spot, place } = this;
    if (!relief || !info) return null;
    let from = 0;
    let to = Math.max(1, 0.3 * (eye.y - relief.at(eye.x, eye.z)));
    for (let left = this.gap(eye, way, to, 0); left > 0; left = this.gap(eye, way, to, 0.002 * to)) {
      from = to;
      to += Math.max(0.5 * left, 0.012 * to);
      if (to > this.reach) return null;
    }
    for (let i = 0; i < 14; i++) {
      const middle = (from + to) / 2;
      if (this.gap(eye, way, middle, 0.002 * middle) > 0) from = middle;
      else to = middle;
    }
    const level = relief.levelAt(spot.x, spot.z);
    const [photo, height] = place.source;
    return {
      ...this.plane.degrees(spot.x, spot.z),
      height: relief.at(spot.x, spot.z),
      at: way.clone().multiplyScalar(to).add(eye),
      ...(level < 0 ? {} : {
        slope: relief.slope(level, spot.x, spot.z),
        grain: [Math.max(photo, (2000 * info.levels[level].half) / info.levels[level].photo), Math.max(height, relief.levels[level].step)] as const,
      }),
    };
  }

  axes(spot: Spot, up: THREE.Vector3, north: THREE.Vector3): void {
    const { x, z } = this.plane.at(spot);
    const turn = this.plane.north(x, z);
    up.copy(UP);
    north.set(Math.sin(turn), 0, -Math.cos(turn));
  }

  sample(spot: Spot, grain: number): Sample | null {
    const { relief, plane, place, globe } = this;
    if (!relief) return null;
    const { x, z } = plane.at(spot);
    const level = relief.levelAt(x, z);
    if (level < 0) return globe.sample(spot);
    return { height: relief.at(x, z, grain), grain: Math.max(place.source[1], relief.levels[level].step, grain) };
  }

  // ---- 飛行 ----

  // その標高から見える、いちばん遠い山までの距離
  private horizon(y: number): number {
    const over = (h: number) => Math.sqrt(2 * this.look.radius * Math.max(h - this.low, 1));
    return over(y) + over(this.high);
  }

  clearance(x: number, z: number): number {
    return Math.max(this.least, SPREAD * Math.max(Math.abs(x), Math.abs(z)));
  }

  strayed({ x, z }: THREE.Vector3): boolean {
    return Math.max(Math.abs(x), Math.abs(z)) > EDGE * this.wide;
  }

  // 地形が大きいほど、離れて見る。来た方から見下ろす
  overlook(place: Spot, size: number, from: THREE.Vector3): Landmark | null {
    const { relief, look } = this;
    const { x, z } = this.plane.at(place);
    if (!relief || Math.max(Math.abs(x), Math.abs(z)) > 0.9 * this.wide) return null;
    const away = Math.hypot(from.x - x, from.z - z);
    const far = clamp(1300 * size, 8 * this.clearance(x, z), 1.2 * look.ceiling);
    const [east, south] = away > 0.3 * far ? [(from.x - x) / away, (from.z - z) / away] : [0, 1];
    const [px, pz] = [x + east * far, z + south * far];
    const up = Math.min(0.5 * far, 0.6 * look.ceiling);
    return { name: '', pos: new THREE.Vector3(x, relief.at(x, z), z), from: new THREE.Vector3(px, Math.max(relief.at(px, pz), relief.at(x, z)) + up, pz) };
  }

  // 平面での位置を、景色の中の位置に直す。地平線の向こうの物は、地平線の上に出す
  drawn(pos: THREE.Vector3, eye: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const { radius } = this.look;
    bend(radius, eye, pos.x, pos.z, pos.y, out);
    const dip = Math.sqrt((2 * Math.max(eye.y - this.low, 0)) / radius);
    const far = Math.hypot(out.x, out.z);
    if (far > dip * radius) out.y = Math.max(out.y, -dip * far);
    return out.add(eye);
  }

  // 真下の地面の、日の当たる割合と、地面に対する太陽の高さの正弦。まわりの山の影も調べる
  light(x: number, z: number): [sunlit: number, slant: number] {
    const { relief, sun } = this;
    if (!relief) return [1, 1];
    const reach = Math.max(2, relief.levels[relief.levels.length - 1].step);
    const dx = (relief.at(x + reach, z) - relief.at(x - reach, z)) / (2 * reach);
    const dz = (relief.at(x, z + reach) - relief.at(x, z - reach)) / (2 * reach);
    const slant = (sun.y - dx * sun.x - dz * sun.z) / Math.hypot(dx, 1, dz);
    const flat = Math.hypot(sun.x, sun.z);
    const ground = relief.at(x, z);
    for (let t = 3 * reach; ; t *= 1.12) { // 日ざしの来るほうへたどる
      const y = ground + t * sun.y + (t * flat) ** 2 / (2 * this.look.radius);
      if (y > this.high) return [1, slant];
      if (relief.at(x + t * sun.x, z + t * sun.z, 0.02 * t) > y) return [0, slant];
    }
  }

  follow(camera: THREE.PerspectiveCamera): void {
    this.view.update(camera, this.plan !== PLANS.full);
    this.settle(camera.position, this.view);
  }

  private settle(position: THREE.Vector3, view: ViewWedge | null): void {
    const { ground, relief, look } = this;
    if (!ground || !relief) return;
    const { uniforms } = ground;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const near = Math.max(1, position.y - relief.at(position.x, position.z));
    this.reach = this.horizon(position.y);
    this.range = [clamp(0.1 * near, 0.5, 4000), 1.9 * this.reach];
    ground.follow(position, view, near, this.reach);

    // 標高の色の範囲は、見えている広さに合う正方形の、低い所から高い所まで
    let i = relief.levelAt(position.x, position.z);
    while (i > 0 && relief.levels[i].half < 2.5 * near) i--;
    const { low, high, step } = this.shades[Math.max(i, 0)];
    const ease = this.shade < 0 ? 1 : 1 - Math.exp(-SETTLE * dt);
    this.shade = Math.max(i, 0);
    const range: THREE.Vector3 = uniforms.uRange.value;
    range.set(THREE.MathUtils.lerp(range.x, low, ease), THREE.MathUtils.lerp(range.y, high, ease), step);

    look.air?.haze(position.y, uniforms.uHaze.value);
    uniforms.uGrid.value += ((this.grid ? 1 : 0) - uniforms.uGrid.value) * (1 - Math.exp(-6 * dt));
    if (uniforms.uGrid.value > 0.002) this.rule(position, near, uniforms);
    this.sky?.position.copy(position);
    if (this.place.body === 'moon' && earth) {
      const far = 1.1 * this.reach;
      earth.group.position.copy(position).addScaledVector(this.earthWay, far);
      earth.group.scale.setScalar(far * Math.tan(EARTH_SIZE / 2));
    }
  }

  // 経緯線の間隔と、カメラの近くでの、緯度と経度の変わり方
  private rule({ x, z }: THREE.Vector3, near: number, { uLines, uPole, uLat, uLon }: Record<string, THREE.IUniform>): void {
    const { plane, look, place } = this;
    const span = radToDeg((1.2 * near) / look.radius);
    const step = degToRad(LINES.find((degrees) => degrees <= span) ?? LINES[LINES.length - 1]);
    const at = plane.degrees(x, z);
    const [lat, lon] = [degToRad(at.lat) / step, degToRad(at.lon) / step];
    if (Math.abs(place.centre.lat) > POLAR) {
      const south = place.centre.lat < 0;
      const pole = plane.at({ lat: south ? -90 : 90, lon: 0 });
      uLines.value.set(lat, lon, step, 1);
      uPole.value.set(pole.x, pole.z, south ? 1 : -1, degToRad(place.centre.lon));
      return;
    }
    uLines.value.set(lat, lon, step, 0);
    const h = 1e-3 * look.radius;
    // (dx, dz) だけ離れた所との、緯度と経度の差。線の間隔を1とする
    const off = (dx: number, dz: number) => {
      const there = plane.degrees(x + dx * h, z + dz * h);
      const east = ((there.lon - at.lon + 540) % 360) - 180;
      return [degToRad(there.lat - at.lat) / step, degToRad(east) / step];
    };
    const [e, w, s, n, se, nw, ne, sw] = [off(1, 0), off(-1, 0), off(0, 1), off(0, -1), off(1, 1), off(-1, -1), off(1, -1), off(-1, 1)];
    for (const [k, { value: [first, second] }] of [uLat, uLon].entries()) {
      first.set((e[k] - w[k]) / (2 * h), (s[k] - n[k]) / (2 * h), 0);
      second.set((e[k] + w[k]) / (2 * h * h), (se[k] + nw[k] - ne[k] - sw[k]) / (4 * h * h), (s[k] + n[k]) / (2 * h * h));
    }
  }

  close(): void {
    this.closed = true;
    this.ground?.close();
    for (const { texture } of this.waiting) texture.dispose();
    for (const texture of [...this.photos, this.tint, this.ramp]) texture?.dispose();
    this.sky?.material.dispose();
    this.group.clear();
  }
}
