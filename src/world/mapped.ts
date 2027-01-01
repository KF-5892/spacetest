import * as THREE from 'three';
import { BODIES, KM_PER_UNIT, radiusOf } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import { Figure } from '../sky/geodesy';
import type { Charted, Layer, Legend, Readout, Sample, Spot, Views } from './charted';
import { bandAt, createRings } from './rings';

// ============================================================
// 探査機と望遠鏡の観測から作った地図を貼った惑星。地図の作り方は tools/planets/
//  - 緯度と経度は、岩石の惑星と月では中心から測った角度、巨大惑星では表面の傾きから測った角度
//  - 北極が +Y、経度0度が +X、東経90度が -Z を向く
//  - 起伏の陰影は、標高から求めた地面の傾きで付ける(強調しない)
// ============================================================

const LAYER_NAMES: Record<Layer, string> = {
  look: '見た目の色', strong: '色を強調', radar: 'レーダー', height: '標高', slope: '傾斜', deep: 'メタンの波長',
};

interface Spec {
  layers: Layer[];
  steep: number;     // 傾きの画像に入っている、いちばん急な勾配。0なら画像がない
  large: Layer[];    // 大きな画像のある地図
  bright: number;    // 画面での明るさの倍率。惑星ごとに、見やすい明るさにそろえる
  dusty: boolean;    // 塵や大気がなく、縁まで明るく見えるか
  graphic: boolean;  // 緯度を、表面の傾きから測るか
  credit: string;
}

const ROCK = { bright: 0.85, graphic: false };
const GIANT = {
  layers: ['look', 'deep'] as Layer[], steep: 0, large: [] as Layer[], bright: 1, dusty: false, graphic: true,
  credit: '地図: NASA/ESA/STScI(ハッブル宇宙望遠鏡 OPAL)',
};
export const MAPS: Record<BodyKind, Spec> = {
  mercury: {
    ...ROCK, layers: ['look', 'strong', 'height'], steep: 0.5, large: ['look', 'strong'], dusty: true,
    credit: '地図と標高: NASA/ジョンズ・ホプキンズ大学応用物理研究所/ワシントン・カーネギー協会(メッセンジャー)、USGS',
  },
  venus: { ...ROCK, layers: ['look', 'radar', 'height'], steep: 0.25, large: ['radar'], bright: 1.05, dusty: false, credit: 'レーダーの地図と標高: NASA/JPL/MIT(マゼラン)、USGS' },
  earth: { ...ROCK, layers: ['look', 'height'], steep: 0, large: [], dusty: false, credit: '地図: NASA Earth Observatory、NOAA。標高: Terrain Tiles(USGS の SRTM と GMTED2010、NOAA の ETOPO1)' },
  moon: { ...ROCK, layers: ['look', 'height'], steep: 0.7, large: ['look'], dusty: true, credit: '地図と標高: NASA/GSFC/MIT(クレメンタイン、LRO)、USGS' },
  mars: {
    ...ROCK, layers: ['look', 'height'], steep: 0.4, large: ['look'], bright: 1, dusty: false,
    credit: '地図と標高: NASA/JPL/GSFC/MIT/アリゾナ州立大学(バイキング、マーズ・グローバル・サーベイヤー)、NASA/ESA/STScI、USGS',
  },
  jupiter: { ...GIANT, large: ['look'] },
  saturn: GIANT,
  uranus: GIANT,
  neptune: GIANT,
};

// 標高の色。基準の高さ0をはさんで、低いほど青く、高いほど赤茶色から白へ
const HEIGHT_RANGE = [-10, 22] as const; // km
export const HEIGHT_COLORS: readonly (readonly [km: number, color: string])[] = [
  [-10, '#10234f'], [-7, '#1c4a86'], [-4, '#3b82b4'], [-1.5, '#93c3cf'], [0, '#e4e3d3'],
  [2, '#d9b77d'], [4.5, '#b87a45'], [8, '#8a4030'], [12, '#7d4a52'], [22, '#ffffff'],
];
const HEIGHT_LEGEND: Legend = {
  low: HEIGHT_RANGE[0], high: HEIGHT_RANGE[1], unit: 'km', colors: HEIGHT_COLORS, ticks: [-8, -4, 0, 4, 8, 12, 20],
  value: ({ height }) => height && height / 1000,
};

const HIGH = { wide: 1080, tall: 540, step: 20 }; // height.bin の升目の数と、値の刻み(m)

export function mapUrl(name: string): string {
  return `${import.meta.env.BASE_URL}planets/${name}`;
}

async function fetchImage(name: string): Promise<ImageBitmap> {
  const reply = await fetch(mapUrl(`${name}.webp`));
  if (!reply.ok) throw new Error(`${name}: ${reply.status}`);
  return createImageBitmap(await reply.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

function textureOf(image: ImageBitmap | null, format: THREE.PixelFormat): THREE.Texture {
  const texture = new THREE.Texture(image ?? undefined);
  texture.format = format;
  texture.wrapS = THREE.RepeatWrapping;
  texture.flipY = false;
  texture.anisotropy = 8;
  texture.needsUpdate = image !== null;
  return texture;
}

// 標高の升目を読む(tools/planets/rocks.py の heights() が作る)。値は基準面からの高さ(m)
async function fetchHeights(kind: BodyKind): Promise<Int16Array> {
  const reply = await fetch(mapUrl(`${kind}-height.bin`));
  if (!reply.ok || !reply.body) throw new Error(`${kind}-height: ${reply.status}`);
  const bytes = new Uint8Array(await new Response(reply.body.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  const { wide, tall, step } = HIGH;
  const count = wide * tall;
  const out = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    const change = ((bytes[i] | (bytes[count + i] << 8)) << 16) >> 16;
    out[i] = change + (i % wide ? out[i - 1] : i ? out[i - wide] : 0);
  }
  for (let i = 0; i < count; i++) out[i] *= step;
  return out;
}

// 半精度の浮動小数。標高(km)をそのまま画像に入れ、間をなめらかに読めるようにする
function heightTexture(metres: Int16Array): THREE.DataTexture {
  const { wide, tall } = HIGH;
  const data = Uint16Array.from(metres, (m) => THREE.DataUtils.toHalfFloat(m / 1000));
  const texture = new THREE.DataTexture(data, wide, tall, THREE.RedFormat, THREE.HalfFloatType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

let ramp: THREE.DataTexture | null = null;
export function heightRamp(): THREE.DataTexture {
  if (ramp) return ramp;
  const [low, high] = HEIGHT_RANGE;
  const data = new Uint8Array(256 * 4);
  const channel = (color: string, at: number) => parseInt(color.slice(1 + 2 * at, 3 + 2 * at), 16);
  for (let i = 0; i < 256; i++) {
    const km = low + ((high - low) * i) / 255;
    const n = Math.max(1, HEIGHT_COLORS.findIndex(([at]) => at >= km));
    const [[k0, c0], [k1, c1]] = [HEIGHT_COLORS[n - 1], HEIGHT_COLORS[n]];
    data.set([0, 1, 2].map((at) => THREE.MathUtils.lerp(channel(c0, at), channel(c1, at), (km - k0) / (k1 - k0))), i * 4);
  }
  ramp = new THREE.DataTexture(data, 256, 1);
  ramp.magFilter = THREE.LinearFilter;
  ramp.needsUpdate = true;
  return ramp;
}

const VERT = /* glsl */ `
varying vec3 vAt;      // 惑星に固定した座標での位置(赤道半径を1とする)
varying vec3 vNormalB; // 同じ座標での、表面に垂直な向き
varying vec3 vPosW;
void main() {
  vAt = position;
  vNormalB = normal;
  vec4 at = modelMatrix * vec4(position, 1.0);
  vPosW = at.xyz;
  gl_Position = projectionMatrix * viewMatrix * at;
}
`;

const FRAG = /* glsl */ `
#define LOW float(${HEIGHT_RANGE[0]})
#define HIGH float(${HEIGHT_RANGE[1]})
uniform sampler2D uMap, uEast, uNorth, uHeight, uRamp;
uniform vec3 uSun, uEye;       // 惑星に固定した座標での、太陽の向きとカメラの位置
uniform vec3 uFlat;            // 地図を読み込むまでの色
uniform float uShown, uLayer, uSteep, uBright, uDusty, uGraphic, uPlain, uGrid;
varying vec3 vAt;
varying vec3 vNormalB;
#ifdef RINGS
uniform sampler2D uVeil;
uniform vec2 uReach; // 輪の画像の、内側と外側の端(赤道半径の倍率)
float veil(vec3 from, vec3 way) {
  float steps = -from.y / way.y;
  float reach = length((from + steps * way).xz);
  if (steps <= 0.0) return 1.0;
  float at = (reach - uReach.x) / (uReach.y - uReach.x);
  if (at < 0.0 || at > 1.0) return 1.0;
  float depth = -log(max(1.0 - texture2D(uVeil, vec2(at, 0.5)).r, 0.004));
  return exp(-depth / max(abs(way.y), 0.02));
}
#endif

// 傾きの画像の値を、勾配に直す
float slope(sampler2D map, vec2 at) {
  float t = (texture2D(map, at).r * 255.0 - 128.0) / 127.0;
  return abs(t) < 0.006 ? 0.0 : sign(t) * t * t * uSteep;
}

float line(float value, float width) { // value が整数になる所に引く線
  float px = fwidth(value);
  return (1.0 - smoothstep(width - 0.5, width + 0.5, abs(fract(value + 0.5) - 0.5) / max(px, 1e-6))) * clamp(0.25 / px - 1.0, 0.0, 1.0);
}

void main() {
  vec3 n = normalize(vNormalB);
  vec3 d = mix(normalize(vAt), n, uGraphic);
  // 経度は、つなぎ目が画面に線となって出ないよう、2通りに計算して変わり方の小さい方を使う
  float a = atan(-d.z, d.x) / 6.2831853;
  float b = fract(a);
  float lon = fwidth(a) <= fwidth(b) + 1e-4 ? a : b;
  float lat = asin(clamp(d.y, -1.0, 1.0)) / 3.14159265;
  vec2 map = vec2(lon + 0.5, 0.5 - lat);

  vec3 east = normalize(vec3(d.z, 0.0, -d.x));
  vec3 north = cross(n, east);
  vec2 tilt = vec2(0.0);
  if (uSteep > 0.0) tilt = vec2(slope(uEast, map), slope(uNorth, map)) * uShown;
  else if (uLayer > 0.5) { // 傾きの画像がない地球では、標高の升目の差から求める
    vec2 cell = vec2(1.0 / 1080.0, 1.0 / 540.0);
    tilt.x = (texture2D(uHeight, map + vec2(cell.x, 0.0)).r - texture2D(uHeight, map - vec2(cell.x, 0.0)).r) / (74.1 * max(cos(lat * 3.14159265), 0.05));
    tilt.y = (texture2D(uHeight, map - vec2(0.0, cell.y)).r - texture2D(uHeight, map + vec2(0.0, cell.y)).r) / 74.1;
  }
  vec3 view = normalize(uEye - vAt);

  // 太陽の光。起伏の陰影は、勾配のとおりに付ける
  vec3 face = normalize(n - tilt.x * east - tilt.y * north);
  float facing = max(dot(n, view), 0.02);
  float lit = max(dot(face, uSun), 0.0) * smoothstep(-0.02, 0.06, dot(n, uSun));
  // 塵に覆われた天体は縁まで明るく、空気や雲のある天体は縁ほど暗い
  float sunny = mix(pow(lit, 0.85) * pow(facing, -0.05), 1.7 * lit / (lit + facing), uDusty);
#ifdef RINGS
  sunny *= veil(vAt, uSun);
#endif
  // 全面を照らす表示。北西から光を当てた地図のように、起伏を強める
  float hill = dot(tilt, vec2(0.7, -0.7));
  float edge = mix(0.6, 1.0, pow(facing, 0.4));

  vec3 color;
  if (uLayer > 0.5) {
    float height = texture2D(uHeight, map).r;
    color = texture2D(uRamp, vec2((height - LOW) / (HIGH - LOW), 0.5)).rgb * clamp(0.94 + 5.0 * hill, 0.45, 1.25) * edge;
  } else {
    vec3 tone = pow(mix(uFlat, texture2D(uMap, map).rgb, uShown), vec3(2.2)) * 2.0;
    float light = mix(sunny + 0.012, clamp(0.9 + 2.5 * hill, 0.35, 1.6) * edge, uPlain);
    color = pow(1.0 - exp(-uBright * tone * light), vec3(1.0 / 2.2));
  }

  if (uGrid > 0.0) {
    // 経緯線。30度ごとに引き、近づくと10度ごとに増やす。赤道と経度0度は濃くする
    vec2 deg = vec2(lon * 360.0, lat * 180.0);
    float polar = step(abs(deg.y), 80.5);
    float coarse = max(line(deg.y / 30.0, 0.6), line(deg.x / 30.0, 0.6) * polar);
    float fine = max(line(deg.y / 10.0, 0.5), line(deg.x / 10.0, 0.5) * polar) * smoothstep(0.02, 0.006, fwidth(deg.y / 10.0));
    float main_ = max(line(deg.y / 180.0, 1.0), line(deg.x / 360.0, 1.0));
    float mark = max(max(0.34 * coarse, 0.2 * fine), 0.75 * main_) * uGrid * smoothstep(0.02, 0.2, facing);
    color = mix(color, main_ > 0.5 ? vec3(1.0, 0.86, 0.55) : vec3(0.75, 0.92, 1.0), mark);
  }
  gl_FragColor = vec4(color, 1.0);
}
`;

export class MappedGlobe implements Charted {
  readonly unit = KM_PER_UNIT;
  readonly group = new THREE.Group();
  readonly radius: number;
  layer: Layer = 'look';
  readonly figure: Figure; // 描く形。地球は、雲や夜の光を描く球に合わせる
  private readonly spec: Spec;
  private readonly material: THREE.ShaderMaterial;
  private readonly globe: THREE.Mesh;
  private readonly maps = new Map<Layer, { texture: THREE.Texture; large: boolean }>();
  private readonly wanted = new Set<string>();
  private slopes: [THREE.Texture, THREE.Texture] | null = null;
  private heights: Int16Array | null = null;
  private readonly rings: ReturnType<typeof createRings> | null;
  private readonly turn = new THREE.Matrix4();
  private readonly up = new THREE.Vector3();
  private closed = false;
  private shown = 0;

  constructor(readonly kind: BodyKind, private readonly small: boolean) {
    this.spec = MAPS[kind];
    const { equator, polar } = BODIES[kind];
    this.radius = radiusOf(kind);
    this.figure = new Figure(kind === 'earth' ? 1 : polar / equator, this.spec.graphic);
    this.rings = kind === 'saturn' || kind === 'uranus' || kind === 'neptune' ? createRings(kind, this.spec.bright) : null;
    const blank = textureOf(null, THREE.RGBAFormat);
    this.material = new THREE.ShaderMaterial({
      defines: kind === 'saturn' ? { RINGS: '' } : {},
      uniforms: {
        uMap: { value: blank }, uEast: { value: blank }, uNorth: { value: blank }, uHeight: { value: blank }, uRamp: { value: heightRamp() },
        uSun: { value: new THREE.Vector3(1, 0, 0) }, uEye: { value: new THREE.Vector3() }, uFlat: { value: new THREE.Color().setStyle(FLAT[kind], THREE.LinearSRGBColorSpace) },
        uShown: { value: 0 }, uLayer: { value: 0 }, uSteep: { value: 0 }, uBright: { value: this.spec.bright },
        uDusty: { value: this.spec.dusty ? 1 : 0 }, uGraphic: { value: this.spec.graphic ? 1 : 0 }, uPlain: { value: 0 }, uGrid: { value: 0 },
        ...(this.rings?.veil ? { uVeil: { value: this.rings.veil }, uReach: { value: this.rings.reach } } : {}),
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
    });
    // 形は赤道半径1の回転楕円体。極の方へ縮めると、法線も正しく変わる
    const shape = new THREE.SphereGeometry(1, small ? 96 : 160, small ? 48 : 80);
    shape.scale(1, this.figure.flat, 1);
    this.globe = new THREE.Mesh(shape, this.material);
    this.group.add(this.globe);
    if (this.rings) this.group.add(this.rings.group);
    this.group.scale.setScalar(this.radius);
  }

  get layers(): readonly Layer[] {
    return this.spec.layers;
  }

  nameOf(layer: Layer): string {
    return layer === 'look' && this.kind === 'venus' ? '雲' : LAYER_NAMES[layer];
  }

  // 地球は降りる場所に合わせて回るので、自転を早送りできない
  get views(): readonly (keyof Views)[] {
    return this.kind === 'earth' ? ['names', 'grid', 'plain'] : ['names', 'grid', 'plain', 'spin'];
  }

  get legend(): Legend | null {
    return this.layer === 'height' ? HEIGHT_LEGEND : null;
  }

  get credit(): string {
    return this.spec.credit;
  }

  // 画面いっぱいに広がるときの、中心から外側の端までの長さ。輪のある惑星では輪の端
  get reach(): number {
    return this.radius * (this.kind === 'saturn' ? 2.27 : 1);
  }

  get ready(): boolean {
    return this.maps.has(this.layer) || this.layer === 'height';
  }

  setLayer(layer: Layer): void {
    this.layer = layer;
    this.request(false);
  }

  // 地図を取り寄せる。near なら、大きな画像も
  request(near: boolean): void {
    if (this.closed) return;
    const { kind, spec, layer } = this;
    if (spec.layers.includes('height')) {
      this.once('height', () => fetchHeights(kind).then((metres) => {
        if (this.closed) return;
        this.heights = metres;
        this.material.uniforms.uHeight.value = heightTexture(metres);
      }));
    }
    if (spec.steep) this.once('slope', () => this.loadSlopes('-slope-small'));
    if (layer !== 'height' && kind !== 'earth') this.once(layer, () => this.loadMap(layer, false));
    if (!near || this.small) return;
    if (spec.steep) this.once('slope-large', () => this.loadSlopes('-slope'));
    if (spec.large.includes(layer)) this.once(`${layer}-large`, () => this.loadMap(layer, true));
  }

  // 地図の画像。まだなければ取り寄せて、届くまでは null を返す
  sheet(layer: 'look' | 'radar' | 'deep'): THREE.Texture | null {
    const large = !this.small && this.spec.large.includes(layer);
    this.once(large ? `${layer}-large` : layer, () => this.loadMap(layer, large));
    const map = this.maps.get(layer);
    return map && (map.large || !large) ? map.texture : null;
  }

  private once(name: string, load: () => Promise<void>): void {
    if (this.wanted.has(name)) return;
    this.wanted.add(name);
    load().catch((error) => {
      console.warn('惑星の地図を読み込めませんでした', error);
      window.setTimeout(() => this.wanted.delete(name), 8000);
    });
  }

  private async loadMap(layer: Layer, large: boolean): Promise<void> {
    const { kind } = this;
    if (kind === 'venus' && layer === 'look') { // 雲は、目で見える光ではほとんど一様
      this.maps.set(layer, { texture: this.material.uniforms.uMap.value, large: true });
      return;
    }
    const image = await fetchImage(`${kind}${layer === 'look' ? '' : `-${layer}`}${large ? '' : '-small'}`);
    if (this.closed) return image.close();
    const now = this.maps.get(layer);
    if (now?.large) return image.close();
    now?.texture.dispose();
    const texture = textureOf(image, THREE.RGBAFormat);
    this.maps.set(layer, { texture, large });
  }

  private async loadSlopes(tag: string): Promise<void> {
    const image = await fetchImage(`${this.kind}${tag}`);
    const [w, h] = [image.width, image.height / 2];
    const parts = await Promise.all([createImageBitmap(image, 0, 0, w, h), createImageBitmap(image, 0, h, w, h)]);
    image.close();
    if (this.closed || (this.slopes && tag === '-slope-small')) return parts.forEach((part) => part.close());
    this.slopes?.forEach((texture) => texture.dispose());
    this.slopes = [textureOf(parts[0], THREE.RedFormat), textureOf(parts[1], THREE.RedFormat)];
  }

  // eye は宇宙の座標でのカメラの位置。plain: 夜の側も照らす。grid: 経緯線を引く
  update(dt: number, sun: THREE.Vector3, eye: THREE.Vector3, plain: boolean, grid: boolean): void {
    const u = this.material.uniforms;
    const map = this.maps.get(this.layer);
    if (map) u.uMap.value = map.texture;
    if (this.slopes) [u.uEast.value, u.uNorth.value, u.uSteep.value] = [this.slopes[0], this.slopes[1], this.layer === 'look' && this.kind === 'venus' ? 0 : this.spec.steep];
    const flat = this.kind === 'venus' && this.layer === 'look';
    this.shown = Math.min(1, this.shown + (this.ready ? dt * 1.6 : 0));
    u.uShown.value = flat ? 0 : this.shown;
    u.uLayer.value = this.layer === 'height' && this.heights ? 1 : 0;
    const ease = 1 - Math.exp(-6 * dt);
    u.uPlain.value += ((plain || this.layer === 'height' || this.layer === 'radar' ? 1 : 0) - u.uPlain.value) * ease;
    u.uGrid.value += ((grid ? 1 : 0) - u.uGrid.value) * ease;
    this.group.updateMatrixWorld();
    this.turn.copy(this.group.matrixWorld).invert();
    u.uSun.value.copy(sun).transformDirection(this.turn);
    u.uEye.value.copy(eye).applyMatrix4(this.turn);
    this.rings?.update(u.uSun.value, u.uEye.value, u.uPlain.value);
  }

  find(spot: Spot, eye: THREE.Vector3, out: THREE.Vector3): number {
    const { matrixWorld } = this.group;
    this.up.copy(this.figure.place(spot, out)).transformDirection(matrixWorld);
    out.applyMatrix4(matrixWorld);
    return (this.up.dot(eye) - this.up.dot(out)) / eye.distanceTo(out);
  }

  aim(eye: THREE.Vector3, way: THREE.Vector3): Readout | null {
    const from = eye.clone().applyMatrix4(this.turn);
    const dir = way.clone().transformDirection(this.turn);
    const f = this.figure.flat;
    const [o, d] = [from.clone().setY(from.y / f), dir.clone().setY(dir.y / f)];
    const [a, b, c] = [d.dot(d), o.dot(d), o.dot(o) - 1];
    const root = b * b - a * c;
    if (root < 0) return null;
    const steps = (-b - Math.sqrt(root)) / a;
    if (steps < 0) return null;
    const at = from.addScaledVector(dir, steps);
    const spot = this.figure.spot(at);
    return { ...spot, height: this.heightAt(spot.lat, spot.lon), at: at.clone().applyMatrix4(this.group.matrixWorld) };
  }

  // 土星だけ。ほかの惑星の輪は細く、間から向こうの星が見える
  ringAt(eye: THREE.Vector3, way: THREE.Vector3): { name: string; km: number } | null {
    if (this.kind !== 'saturn') return null;
    const from = eye.clone().applyMatrix4(this.turn);
    const dir = way.clone().transformDirection(this.turn);
    const steps = -from.y / dir.y; // 輪は、赤道の面にある
    if (!(steps > 0)) return null;
    const km = from.addScaledVector(dir, steps).length() * BODIES.saturn.equator;
    const name = bandAt(km);
    return name ? { name, km } : null;
  }

  axes(spot: Spot, up: THREE.Vector3, north: THREE.Vector3): void {
    this.figure.axes(spot, up, north);
    up.applyQuaternion(this.group.quaternion);
    north.applyQuaternion(this.group.quaternion);
  }

  sample({ lat, lon }: Spot): Sample | null {
    const height = this.heightAt(lat, lon);
    return height === null ? null : { height, grain: (2000 * Math.PI * BODIES[this.kind].equator) / HIGH.wide };
  }

  // 基準面からの高さ(m)。升目(赤道で約1/3度ごと)の平均なので、小さな山の頂上は実際より低い
  heightAt(lat: number, lon: number): number | null {
    if (!this.heights) return null;
    const { wide, tall } = HIGH;
    const x = ((lon + 180) / 360) * wide - 0.5;
    const y = THREE.MathUtils.clamp(((90 - lat) / 180) * tall - 0.5, 0, tall - 1);
    const [i, j] = [Math.floor(x), Math.min(Math.floor(y), tall - 2)];
    const read = (col: number, row: number) => this.heights![row * wide + ((col + wide) % wide)];
    const { lerp } = THREE.MathUtils;
    return lerp(lerp(read(i, j), read(i + 1, j), x - i), lerp(read(i, j + 1), read(i + 1, j + 1), x - i), y - j);
  }

  close(): void {
    this.closed = true;
    for (const { texture } of this.maps.values()) texture.dispose();
    this.slopes?.forEach((texture) => texture.dispose());
    (this.material.uniforms.uHeight.value as THREE.Texture).dispose();
    this.material.dispose();
    this.globe.geometry.dispose();
    this.rings?.close();
    this.group.removeFromParent();
  }
}

// 地図を読み込むまでの、惑星のおよその色。金星の雲は、この色のまま見せる
const FLAT: Record<BodyKind, string> = {
  mercury: '#6b6560', venus: '#b9ab8d', earth: '#3f5f86', moon: '#6a6865', mars: '#96694a',
  jupiter: '#b3aa95', saturn: '#b5a481', uranus: '#86b4bd', neptune: '#7aa9c6',
};
