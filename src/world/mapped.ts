import * as THREE from 'three';
import { BODIES, KM_PER_UNIT, homeOf, radiusOf } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import { SITED, crafts } from '../sky/crafts';
import { loadDaylight } from '../sky/daylight';
import { Figure } from '../sky/geodesy';
import { FIELD_COLORS, isMagnet, magnetOf, magnetismOf, noteOf, unitOf } from '../sky/magnetism';
import type { MagnetKind } from '../sky/magnetism';
import type { Mission } from '../sky/missions';
import { isRocky } from '../sky/rocks';
import type { Charted, Jump, Keyed, Layer, Legend, Part, Readout, Sample, Spot, Views } from './charted';
import { CraftMarks } from './craftmarks';
import { Cutaway, SPREAD } from './cutaway';
import { FieldLines } from './fieldlines';
import { chartField, epochOf } from './magnetics';
import type { FineMaps, FineUniforms } from './fine';
import { bandAt, createRings } from './rings';
import { ROCK_GLSL, RockMap, isBy } from './rockmap';
import type { SunMap } from './sunmap';

// ============================================================
// 探査機と望遠鏡の観測から作った地図を貼った惑星と衛星。地図の作り方は tools/planets/
//  - 緯度と経度は、岩石の惑星と衛星では中心から測った角度、巨大惑星では表面の傾きから測った角度
//  - 北極が +Y、経度0度が +X、東経90度が -Z を向く
//  - 起伏の陰影は、標高から求めた地面の傾きで付ける(強調しない)。月のほかの衛星の地図には、写真の陰影が入っている
//  - 岩石の惑星と月では、近づいた所に、細かい地図と標高を重ねる(fine.ts)
//  - 惑星の影に入った衛星は暗くなり、衛星の影は惑星に落ちる。影のふちは、太陽の大きさの分だけぼける
// ============================================================

const LAYER_NAMES: Record<Layer, string> = {
  look: '見た目の色', strong: '色を強調', photo: '地形の写真', radar: 'レーダー', infra: '地表(赤外線)', height: '標高', slope: '傾斜', deep: 'メタンの波長', rock: '地質', era: '地質年代', field: '磁場', sun: '日当たり',
};

interface Spec {
  layers: Layer[];
  steep: number;     // 傾きの画像に入っている、いちばん急な勾配。0なら画像がない
  large: Layer[];    // 大きな画像のある地図
  bright: number;    // 画面での明るさの倍率。惑星ごとに、見やすい明るさにそろえる。衛星どうしと、その惑星の明るさの比は、実際に合わせる
  dusty: number;     // 縁まで明るく見える度合い(0〜1)。塵に覆われた暗い天体は1、空気や雲のある天体は0
  graphic: boolean;  // 緯度を、表面の傾きから測るか
  blank?: string;    // 見た目の色に模様がなく、一様な色で描くときの、その呼び名
  names?: Partial<Record<Layer, string>>; // この天体だけの、地図の呼び名
  notes?: Partial<Record<Layer, string>>; // 地図の見方。読み取りの欄と、保存する画像に書く
  seen?: Partial<Record<Layer, readonly [south: number, north: number]>>; // 極の近くに観測のない地図の、観測のある緯度の範囲
  legend?: Legend;   // 標高の凡例。省くと、惑星と月のもの
  sphere?: number;   // 標高が、決まった半径(km)の球からの高さのときの、その半径。形そのものの傾きを、起伏の陰影に入れない
  hill?: number;     // 標高の地図で、起伏の陰影を付ける強さ。省くと5
  step?: number;     // 標高のデータの刻み(m)。省くと20
  credit: string;
}

// 標高の色。基準の高さ0をはさんで、低いほど青く、高いほど赤茶色から白へ
export const HEIGHT_COLORS: Legend['colors'] = [
  [-10, '#10234f'], [-7, '#1c4a86'], [-4, '#3b82b4'], [-1.5, '#93c3cf'], [0, '#e4e3d3'],
  [2, '#d9b77d'], [4.5, '#b87a45'], [8, '#8a4030'], [12, '#7d4a52'], [22, '#ffffff'],
];
const height = (colors: Legend['colors'], ticks: readonly number[], note?: string): Legend => ({
  low: colors[0][0], high: colors[colors.length - 1][0], unit: 'km', colors, ticks, value: (at) => at.height && at.height / 1000, note,
});
const HEIGHT_LEGEND = height(HEIGHT_COLORS, [-8, -4, 0, 4, 8, 12, 20]);
// 小さな衛星の標高。色の順は同じで、目盛りだけを細かくする
const lowLegend = (note: string) => height([
  [-3, '#10234f'], [-2.1, '#1c4a86'], [-1.2, '#3b82b4'], [-0.45, '#93c3cf'], [0, '#e4e3d3'],
  [0.45, '#d9b77d'], [1.2, '#b87a45'], [2.1, '#8a4030'], [2.6, '#7d4a52'], [3, '#ffffff'],
], [-3, -2, -1, 0, 1, 2, 3], note);

const ROCK = { bright: 0.85, graphic: false };
const GIANT = {
  layers: ['look', 'deep'] as Layer[], steep: 0, large: [] as Layer[], bright: 1, dusty: 0, graphic: true,
  credit: '地図: NASA/ESA/STScI(ハッブル宇宙望遠鏡 OPAL)',
};
const PHOTO = { layers: ['look'] as Layer[], steep: 0, large: ['look'] as Layer[], graphic: false }; // 写真をつないだ地図だけがある衛星
const UNMAPPED = { ...PHOTO, large: [] as Layer[], blank: 'およその色(地図なし)', dusty: 1 };
const JOVIAN = '地図: NASA/JPL(ガリレオ、ボイジャー)、USGS';
const SATURNIAN = '地図: NASA/JPL/宇宙科学研究所(カッシーニ、ボイジャー)、USGS';
const URANIAN = '地図は使っていない。色と明るさは、円盤全体の反射の割合から';
export const MAPS: Record<BodyKind, Spec> = {
  mercury: {
    ...ROCK, layers: ['look', 'strong', 'photo', 'height'], steep: 0.5, large: ['look', 'strong', 'photo'], dusty: 1,
    notes: { photo: '太陽が低いときに撮った写真をつないだ地図。影で、起伏がはっきり見える' },
    credit: '地図と標高: NASA/ジョンズ・ホプキンズ大学応用物理研究所/ワシントン・カーネギー協会(メッセンジャー)、USGS',
  },
  venus: {
    ...ROCK, layers: ['look', 'radar', 'height'], steep: 0.25, large: ['radar'], bright: 1.05, dusty: 0, blank: '雲', seen: { radar: [-82.6, 90] },
    notes: { radar: '電波をよく返す、でこぼこの地面やレーダーを向いた斜面が明るい。観測のすき間はまわりの明るさで埋めてある' },
    credit: 'レーダーの地図と標高: NASA/JPL/MIT(マゼラン)、USGS',
  },
  earth: {
    ...ROCK, layers: ['look', 'height'], steep: 0, large: [], dusty: 0,
    notes: { height: '海は、海底の高さ。グリーンランドと南極は、氷の表面の高さ' },
    credit: '地図: NASA Earth Observatory、NOAA。標高: Terrain Tiles(USGS の SRTM と GMTED2010、NOAA の ETOPO1)。グリーンランドと南極の標高: produced using Copernicus WorldDEM-90 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved',
  },
  moon: {
    ...ROCK, layers: ['look', 'photo', 'height'], steep: 0.7, large: ['look', 'photo'], dusty: 1,
    notes: { photo: '太陽が低いときに撮った写真をつないだ地図。影で、起伏がはっきり見える' },
    credit: '地図と標高: NASA/GSFC/MIT/アリゾナ州立大学(クレメンタイン、LRO)、USGS',
  },
  mars: {
    ...ROCK, layers: ['look', 'infra', 'height'], steep: 0.4, large: ['look', 'infra'], bright: 1, dusty: 0, names: { infra: '赤外線の写真' }, seen: { infra: [-87.4, 87.2] },
    notes: { infra: '昼の地面が出す赤外線(波長12.57 µm)。暖かい所ほど明るい。日なたの斜面や、細かい砂や塵は明るく、岩は暗い' },
    credit: '地図と標高: NASA/JPL/GSFC/MIT/アリゾナ州立大学(バイキング、マーズ・グローバル・サーベイヤー、マーズ・オデッセイ)、ESA/DLR/ベルリン自由大学(マーズ・エクスプレス)、NASA/ESA/STScI、USGS',
  },
  jupiter: { ...GIANT, large: ['look'] },
  saturn: GIANT,
  uranus: GIANT,
  neptune: GIANT,
  phobos: {
    ...PHOTO, layers: ['look', 'height'], bright: 0.342, dusty: 1,
    credit: '地図: NASA(バイキング)、P. Stooke(西オンタリオ大学)、USGS。標高: ESA/DLR/ベルリン自由大学(マーズ・エクスプレス)、USGS',
    legend: lowLegend('半径11.1 kmの球からの高さ'), sphere: 11.1, hill: 1.2, step: 5,
  },
  deimos: { ...UNMAPPED, bright: 0.342, credit: URANIAN },
  io: { ...PHOTO, layers: ['look', 'strong'], large: ['look', 'strong'], bright: 1.333, dusty: 0.5, credit: JOVIAN },
  europa: { ...PHOTO, bright: 1.316, dusty: 0.5, credit: JOVIAN },
  ganymede: { ...PHOTO, bright: 0.846, dusty: 0.75, credit: JOVIAN },
  callisto: { ...PHOTO, bright: 0.361, dusty: 1, credit: JOVIAN },
  mimas: { ...PHOTO, bright: 1.034, dusty: 0.5, credit: '地図: NASA/JPL/宇宙科学研究所(カッシーニ)、DLR、USGS' },
  enceladus: {
    ...PHOTO, layers: ['look', 'height'], bright: 1.412, dusty: 0.5, credit: `${SATURNIAN}。標高: USGS(Bland ほか 2020)`,
    legend: lowLegend('形に合わせた楕円体からの高さ'), step: 10,
  },
  tethys: { ...PHOTO, bright: 1.208, dusty: 0.5, credit: SATURNIAN },
  dione: { ...PHOTO, bright: 1.024, dusty: 0.5, credit: SATURNIAN },
  rhea: { ...PHOTO, bright: 0.963, dusty: 0.5, credit: SATURNIAN },
  titan: { ...PHOTO, layers: ['look', 'infra'], large: ['infra'], bright: 0.34, dusty: 0, blank: 'もや', credit: '地図: NASA/JPL/宇宙科学研究所(カッシーニ、波長938 nm)、USGS' },
  iapetus: { ...PHOTO, bright: 0.517, dusty: 0.75, credit: SATURNIAN },
  miranda: { ...UNMAPPED, bright: 0.491, credit: URANIAN },
  ariel: { ...UNMAPPED, bright: 0.619, credit: URANIAN },
  umbriel: { ...UNMAPPED, bright: 0.328, credit: URANIAN },
  titania: { ...UNMAPPED, bright: 0.491, credit: URANIAN },
  oberon: { ...UNMAPPED, bright: 0.437, credit: URANIAN },
  triton: { ...PHOTO, layers: ['look', 'strong'], large: ['look', 'strong'], bright: 1.459, dusty: 0.5, credit: '地図: NASA/JPL(ボイジャー2号)、USGS' },
};

export const HIGH = { wide: 1080, tall: 540 }; // height.bin の升目の数
const SHADES = 7; // 影を落とす天体の数の上限。いちばん多い土星の衛星の数
const SHINY: readonly Layer[] = ['photo', 'height', 'radar', 'infra', 'rock', 'era', 'field', 'sun']; // 太陽の光で見た姿ではないので、いつも全面を照らす地図
export const isPicture = (layer: Layer): boolean => layer === 'photo' || layer === 'infra'; // 影の写った写真。起伏の陰影は重ねない
export const isDrawn = (layer: Layer): boolean => layer === 'rock' || layer === 'era' || layer === 'field' || layer === 'sun'; // 色を塗った地図。下に見える写真の細かさは、示さない
// 近づいた所に、細かい地図を重ねる天体(FR-85)。値は、標高の、1区画の升目の数(1辺)
export const FINE: Partial<Record<BodyKind, number>> = { mercury: 128, venus: 128, earth: 256, moon: 256, mars: 256 };

// 磁場の凡例。地面に垂直な成分を、上向きを正として示す
const fieldLegends = new Map<MagnetKind, Legend>();
function fieldLegend(kind: MagnetKind): Legend {
  const made = fieldLegends.get(kind);
  if (made) return made;
  const { range, crust } = magnetOf(kind);
  const unit = unitOf(kind);
  const size = unit === 'nT' ? 1 : 1000;
  const most = range / size;
  const legend: Legend = {
    low: -most, high: most, unit, colors: FIELD_COLORS.map(([value, color]) => [value * most, color] as const), ticks: [-1, -0.5, 0, 0.5, 1].map((part) => part * most),
    value: (at) => (at.field ? at.field.up / size : null),
    note: `橙は磁力線が出る所、青は入る所。${crust ? '外れた値も端の色' : '白い線は、磁場が水平'}`,
  };
  fieldLegends.set(kind, legend);
  return legend;
}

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
export async function fetchHeights(kind: BodyKind, step: number): Promise<Int16Array> {
  const reply = await fetch(mapUrl(`${kind}-height.bin`));
  if (!reply.ok || !reply.body) throw new Error(`${kind}-height: ${reply.status}`);
  const bytes = new Uint8Array(await new Response(reply.body.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  const { wide, tall } = HIGH;
  const count = wide * tall;
  const out = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    const change = ((bytes[i] | (bytes[count + i] << 8)) << 16) >> 16;
    out[i] = change + (i % wide ? out[i - 1] : i ? out[i - wide] : 0);
  }
  for (let i = 0; i < count; i++) out[i] *= step;
  return out;
}

// 半精度の浮動小数。標高(km)をそのまま画像に入れ、間をなめらかに読めるようにする。
// base を渡すと、2つ目の値に、そこからの高さ(km)を入れる
function heightTexture(metres: Int16Array, base?: (lat: number, lon: number) => number): THREE.DataTexture {
  const { wide, tall } = HIGH;
  const half = (m: number) => THREE.DataUtils.toHalfFloat(m / 1000);
  const data = base
    ? Uint16Array.from({ length: 2 * metres.length }, (_, i) => {
      const [at, row] = [i >> 1, Math.floor(i / 2 / wide)];
      return half(metres[at] - (i % 2 ? 1000 * base(90 - ((row + 0.5) * 180) / tall, (((at % wide) + 0.5) * 360) / wide - 180) : 0));
    })
    : Uint16Array.from(metres, half);
  const texture = new THREE.DataTexture(data, wide, tall, base ? THREE.RGFormat : THREE.RedFormat, THREE.HalfFloatType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// 磁場の、地面に垂直な成分。色の範囲の端を±1とする
function fieldTexture(up: Float32Array, wide: number, tall: number, range: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(Uint16Array.from(up, (value) => THREE.DataUtils.toHalfFloat(value / range)), wide, tall, THREE.RedFormat, THREE.HalfFloatType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// 凡例の色を、両端の間で256段に分ける。4つずつが、赤・緑・青と、使わない値
export function rampData(colors: Legend['colors']): Uint8Array<ArrayBuffer> {
  const [low, high] = [colors[0][0], colors[colors.length - 1][0]];
  const data = new Uint8Array(256 * 4);
  const channel = (color: string, at: number) => parseInt(color.slice(1 + 2 * at, 3 + 2 * at), 16);
  for (let i = 0; i < 256; i++) {
    const km = low + ((high - low) * i) / 255;
    const n = Math.max(1, colors.findIndex(([at]) => at >= km));
    const [[k0, c0], [k1, c1]] = [colors[n - 1], colors[n]];
    data.set([0, 1, 2].map((at) => THREE.MathUtils.lerp(channel(c0, at), channel(c1, at), (km - k0) / (k1 - k0))), i * 4);
  }
  return data;
}

const ramps = new Map<Legend['colors'], THREE.DataTexture>();
function rampOf(colors: Legend['colors']): THREE.DataTexture {
  const made = ramps.get(colors);
  if (made) return made;
  const ramp = new THREE.DataTexture(rampData(colors), 256, 1);
  ramp.magFilter = THREE.LinearFilter;
  ramp.needsUpdate = true;
  ramps.set(colors, ramp);
  return ramp;
}
export const heightRamp = (): THREE.DataTexture => rampOf(HEIGHT_COLORS);

// 球の形は、どの天体も同じ物を使い、頂点の計算で、それぞれの楕円体に縮める
const balls = new Map<number, THREE.SphereGeometry>();
function ball(rows: number): THREE.SphereGeometry {
  let made = balls.get(rows);
  if (!made) balls.set(rows, (made = new THREE.SphereGeometry(1, 2 * rows, rows)));
  return made;
}
const COARSE = 0.02; // 見かけの半径(ラジアン)がこれより小さければ、粗い球で描く

const VERT = /* glsl */ `
uniform vec3 uShape;   // 楕円体の、3つの軸の長さ(赤道半径を1とする)
varying vec3 vAt;      // 惑星に固定した座標での位置(赤道半径を1とする)
varying vec3 vNormalB; // 同じ座標での、表面に垂直な向き
${SPREAD}
void main() {
  vec3 at = spread(position, uv.x);
  vAt = at * uShape;
  vNormalB = at / uShape;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vAt, 1.0);
}
`;

const FRAG = /* glsl */ `
#define SHADES ${SHADES}
uniform sampler2D uMap, uEast, uNorth, uHeight, uRamp, uField, uPoles; // uField と uPoles は、磁場か日光の、値と色
uniform vec3 uSun, uEye;       // 惑星に固定した座標での、太陽の向きとカメラの位置
uniform vec3 uFlat;            // 地図を読み込むまでの色
uniform vec2 uRange;           // 標高の色の、両端の高さ(km)
uniform float uShown, uLayer, uSteep, uBright, uDusty, uGraphic, uPlain, uGrid;
uniform float uSpan, uHill;    // 赤道での、標高の升目2つ分の長さ(km)と、起伏の陰影の強さ
uniform float uCoast, uTrace;  // 磁場の地図で、陸と海を明るさで分けるか。見た目の色の模様を、どれだけ残すか
uniform float uLevel;          // 磁場が水平になる所の線の濃さ
uniform vec4 uShades[SHADES];  // 太陽の光をさえぎるかもしれない天体の、位置と半径。使わない分は半径が0
uniform float uSunSize;        // 太陽の見かけの半径(ラジアン)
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

// 太陽の円盤のうち、ほかの天体に隠されていない割合
float open(vec3 at) {
  float left = 1.0;
  for (int i = 0; i < SHADES; i++) {
    vec4 shade = uShades[i];
    if (shade.w <= 0.0) break;
    vec3 to = shade.xyz - at;
    if (dot(to, uSun) <= 0.0) continue;
    float far = length(to);
    float off = length(cross(to, uSun)) / far; // 太陽の中心と天体の中心の、見かけの間隔
    float size = shade.w / far;
    float most = min(1.0, size * size / (uSunSize * uSunSize));
    left *= 1.0 - most * (1.0 - smoothstep(abs(size - uSunSize), size + uSunSize, off));
  }
  return left;
}

// 傾きの画像の値を、勾配に直す
float slope(float value, float steep) {
  float t = (value * 255.0 - 128.0) / 127.0;
  return abs(t) < 0.006 ? 0.0 : sign(t) * t * t * steep;
}

#ifdef FINE
// 近づいた所に重ねる、細かい地図(fine.ts)。緯度67.5度までは11.25度四方の区画を並べた絵、極のまわりは、極を中心にした図
uniform sampler2D uTile, uCap, uReady; // uReady は、区画の角ごとの濃さ(赤と緑)と、区画を置いてあるか(青とアルファ)
uniform sampler2DArray uLean, uCapLean; // 地面の傾き。1枚目が東(極の図では右)、2枚目が北(下)
uniform vec4 uPane, uCaps; // 絵に並べた区画の数(地図、傾き)。極の図の濃さ(地図、傾き)と、北極なら1・南極なら-1・図がなければ0と、いちばん急な勾配(傾きの絵がなければ0)
uniform float uNear;       // 0なら使わない。1なら地図の色を置きかえ、2なら明るさだけを置きかえる
vec2 over(vec2 under, float value, float share) { // 値と濃さの組に、さらに値を重ねる
  float all = under.y + share - under.y * share;
  return vec2(mix(under.x, value, share / max(all, 1e-4)), all);
}
// 2枚の絵の、標高(km)か傾きの、東と北への勾配
vec2 rise(sampler2D map, vec2 at, vec2 cell, vec2 span) { // cell は升目1つ分、span はその2つ分の長さ(km)
  return vec2(
    textureLod(map, at + vec2(cell.x, 0.0), 0.0).r - textureLod(map, at - vec2(cell.x, 0.0), 0.0).r,
    textureLod(map, at - vec2(0.0, cell.y), 0.0).r - textureLod(map, at + vec2(0.0, cell.y), 0.0).r) / span;
}
#endif

float line(float value, float width) { // value が整数になる所に引く線
  float px = fwidth(value);
  return (1.0 - smoothstep(width - 0.5, width + 0.5, abs(fract(value + 0.5) - 0.5) / max(px, 1e-6))) * clamp(0.25 / px - 1.0, 0.0, 1.0);
}

float zero(float value) { // value が0になる所に引く線
  return 1.0 - smoothstep(0.5, 1.5, abs(value) / max(fwidth(value), 1e-6));
}

#ifdef ROCKS
${ROCK_GLSL}
#endif

#ifdef SUNLIT
uniform vec2 uNodes, uLimits; // 日光の升目の数と、白夜の境・極夜の境の緯度(度)
uniform float uFine;          // 画面の1pxあたりの、画素の数
uniform float uDark;          // 惑星の影の中なら1
uniform vec2 uNoon;           // 太陽が真上に来ている所の、画面での位置(画素)
float apart(float value) { // 値が0になる所までの長さ(px)
  return abs(value) / max(length(vec2(dFdx(value), dFdy(value))), 1e-6) / uFine;
}
vec3 rule(vec3 color, float px, vec3 pen) { // 明るい地でも暗い地でも見えるように、暗いふちを付けた線
  return mix(mix(color, vec3(0.02, 0.04, 0.1), 0.6 * (1.0 - smoothstep(1.2, 2.6, px))), pen, 1.0 - smoothstep(0.4, 1.3, px));
}
#endif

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
  if (uSteep > 0.0) tilt = vec2(slope(texture2D(uEast, map).r, uSteep), slope(texture2D(uNorth, map).r, uSteep)) * uShown;
  else if (uLayer > 0.5 && uLayer < 2.5) { // 傾きの画像がない天体では、標高の升目の差から求める
    vec2 cell = vec2(1.0 / 1080.0, 1.0 / 540.0);
    tilt.x = (texture2D(uHeight, map + vec2(cell.x, 0.0)).RISE - texture2D(uHeight, map - vec2(cell.x, 0.0)).RISE) / (uSpan * max(cos(lat * 3.14159265), 0.05));
    tilt.y = (texture2D(uHeight, map - vec2(0.0, cell.y)).RISE - texture2D(uHeight, map + vec2(0.0, cell.y)).RISE) / uSpan;
  }
  float strength = uHill;
#ifdef FINE
  vec2 close = vec2(0.0); // 細かい地図の値と、その濃さ
  if (uNear > 0.5) {
    // 絵は、画素ごとに変わる分岐の外で読む。縮めた絵の段を、となりの画素との差から自動で選ばせるためで、差を渡して読むより、ずっと速い
    vec2 at = map * vec2(32.0, 16.0); // 区画で数えた位置
    vec2 share = texture(uReady, (at + 0.5) / vec2(32.0, 17.0)).rg * texelFetch(uReady, ivec2(mod(at.x, 32.0), at.y), 0).ba * (1.0 - smoothstep(66.0, 67.4, abs(lat) * 180.0));
    bool sloped = uCaps.w > 0.0; // 傾きの絵を使っているか
    bool fromHeight = uSteep == 0.0 && uLayer > 0.5 && uLayer < 1.5; // 傾きの画像がない地球では、細かい標高の差から求める
    float span = uSpan * 1080.0 / (32.0 * FINE);
    close = vec2(texture(uTile, at / uPane.xy).r, share.x);
    if (sloped) {
      vec2 p = at / uPane.zw;
      tilt = mix(tilt, vec2(slope(texture(uLean, vec3(p, 0.0)).r, uCaps.w), slope(texture(uLean, vec3(p, 1.0)).r, uCaps.w)), share.y);
    } else if (fromHeight) tilt = mix(tilt, rise(uTile, at / uPane.xy, 1.0 / (FINE * uPane.xy), span * vec2(max(cos(lat * 3.14159265), 0.1), 1.0)), share.x);
    float leaning = 0.0; // 極の図の傾きの濃さ
    if (uCaps.z != 0.0) {
      float turn = atan(length(d.xz), abs(d.y)) / 0.52359878; // 極からの角度。図の端(30度)を1とする
      vec2 way = vec2(d.x, -d.z) / max(length(d.xz), 1e-6);
      vec2 cap = 0.5 + 0.5 * turn * way;
      vec2 capped = uCaps.xy * (1.0 - smoothstep(0.867, 0.967, turn)) * step(0.0, d.y * uCaps.z);
      vec2 steep = vec2(0.0); // 図の右と下への勾配
      close = over(close, texture(uCap, cap).r, capped.x);
      if (sloped) {
        steep = vec2(slope(texture(uCapLean, vec3(cap, 0.0)).r, uCaps.w), slope(texture(uCapLean, vec3(cap, 1.0)).r, uCaps.w));
        leaning = capped.y;
      } else if (fromHeight) {
        steep = rise(uCap, cap, vec2(0.2 / FINE), vec2(span * 32.0 / 30.0)) * vec2(1.0, -1.0);
        leaning = capped.x;
      }
      tilt = mix(tilt, vec2(way.x * steep.y - way.y * steep.x, -uCaps.z * dot(steep, way)), leaning);
    }
    strength *= 1.0 - 0.45 * max(leaning, uSteep > 0.0 ? share.y : share.x); // 細かく見るほど斜面は急になり、白と黒に飛んでしまうので、弱める
  }
#endif
  vec3 view = normalize(uEye - vAt);

  // 太陽の光。起伏の陰影は、勾配のとおりに付ける
  vec3 face = normalize(n - tilt.x * east - tilt.y * north);
  float facing = max(dot(n, view), 0.02);
  float lit = max(dot(face, uSun), 0.0) * smoothstep(-0.02, 0.06, dot(n, uSun));
  // 塵に覆われた天体は縁まで明るく、空気や雲のある天体は縁ほど暗い
  float sunny = mix(pow(lit, 0.85) * pow(facing, -0.05), 1.7 * lit / (lit + facing), uDusty);
  sunny *= open(vAt);
#ifdef RINGS
  sunny *= veil(vAt, uSun);
#endif
  // 全面を照らす表示。北西から光を当てた地図のように、起伏を強める
  float hill = dot(tilt, vec2(0.7, -0.7));
  float edge = mix(0.6, 1.0, pow(facing, 0.4));

  vec3 color;
#ifdef ROCKS
  if (uLayer > 2.5) { // 地質図。塗らない所は、暗い写真のまま残す
    float mark;
    vec4 ink = rocks(map, mark);
    float tone = mix(0.9, dot(texture2D(uMap, map).rgb, vec3(0.6)), uShown); // 写真の明るさ。平均が0.9ほど
    float around = mix(0.9, dot(texture2D(uMap, map, 5.0).rgb, vec3(0.6)), uShown); // まわりを平均した明るさ。起伏だけを色に重ねるため
    color = ink.rgb * 0.93 * mix(1.0, clamp(tone / max(around, 0.05), 0.5, 1.3), uTrace) + (1.0 - ink.a) * vec3(0.3, 0.32, 0.36) * tone;
    color *= clamp(1.0 + 0.5 * uHill * hill, 0.55, 1.3) * edge * (1.0 - 0.6 * mark);
  } else
#endif
  if (uLayer > 1.5) {
#ifdef SUNLIT
    // 日の当たり方は地面の向きで決まるので、地面に垂直な向きから測った緯度と経度で読む
    float high = asin(clamp(n.y, -1.0, 1.0));
    float up = texture2D(uField, (vec2(atan(-n.z, n.x) / 6.2831853 + 0.5, 0.5 - high / 3.14159265) * (uNodes - vec2(0.0, 1.0)) + 0.5) / uNodes).r;
#else
    float up = texture2D(uField, map).r;
#endif
    color = texture2D(uPoles, vec2(0.5 + 0.5 * up, 0.5)).rgb;
    color *= clamp(1.0 + 0.5 * uHill * hill, 0.55, 1.35) * (1.0 + uTrace * (dot(texture2D(uMap, map).rgb, vec3(0.6)) - 0.9)) * edge;
    color *= 1.0 + uCoast * (0.32 * smoothstep(-0.02, 0.02, texture2D(uHeight, map).r) - 0.24); // 陸を明るくして、海岸線を見せる
#ifdef SUNLIT
    float above = dot(n, uSun);
    float stripe = 6.4 * abs(fract((gl_FragCoord.x + gl_FragCoord.y) / (9.0 * uFine)) - 0.5); // 斜線までの長さ(px)
    color = mix(color, vec3(0.2, 0.35, 0.7), 0.6 * max(uDark, smoothstep(0.0, -0.01, above)) * (1.0 - smoothstep(0.3, 1.1, stripe)));
    color = rule(color, apart(above), vec3(0.8, 0.9, 1.0));
    color = rule(color, apart(degrees(high) - uLimits.x), vec3(1.0, 0.95, 0.86));
    color = rule(color, apart(degrees(high) - uLimits.y), vec3(0.5, 0.65, 0.96));
    float noon = distance(gl_FragCoord.xy, uNoon) / uFine;
    color = rule(color, min(abs(noon - 6.0), max(noon - 0.8, 0.0)), vec3(1.0));
#else
    color = mix(color, vec3(0.95, 0.96, 1.0), uLevel * zero(up));
#endif
  } else if (uLayer > 0.5) {
    float height = texture2D(uHeight, map).r;
#ifdef FINE
    height = mix(height, close.x, close.y);
#endif
    color = texture2D(uRamp, vec2((height - uRange.x) / (uRange.y - uRange.x), 0.5)).rgb * clamp(0.94 + strength * hill, 0.45, 1.25) * edge;
  } else {
    vec3 photo = texture2D(uMap, map).rgb;
#ifdef FINE
    photo = mix(photo, uNear > 1.5 ? photo * close.x / max(dot(photo, vec3(0.299, 0.587, 0.114)), 0.01) : vec3(close.x), close.y);
#endif
    vec3 tone = pow(mix(uFlat, photo, uShown), vec3(2.2)) * 2.0;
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
  readonly layers: readonly Layer[];
  readonly figure: Figure; // 描く形。地球は、雲や夜の光を描く球に合わせる
  // 影を落とすかもしれない天体。この天体に固定した座標での位置と半径で、赤道半径を1とする
  readonly shades = Array.from({ length: SHADES }, () => new THREE.Vector4());
  private readonly spec: Spec;
  private readonly material: THREE.ShaderMaterial;
  private readonly globe: THREE.Mesh;
  private readonly maps = new Map<Layer, { texture: THREE.Texture; large: boolean }>();
  private readonly wanted = new Set<string>();
  private slopes: [THREE.Texture, THREE.Texture] | null = null;
  private heights: Int16Array | null = null;
  private readonly rings: ReturnType<typeof createRings> | null;
  private readonly cutaway: Cutaway;
  private readonly magnet: MagnetKind | null; // 自分の磁場を持つか
  private fieldLines: FieldLines | null = null; // 初めて磁力線を出すときに作る
  private epoch = '';      // 磁場の地図の年代
  private charting = false; // 地図を計算しているところか
  private fielded: 'map' | 'lines' | null = null; // 磁場の地図か、磁力線を出しているか
  private marks: CraftMarks | null = null; // 初めて探査機の印を出すときに作る
  private rock: RockMap | null = null; // 初めて地質図を出すときに読み込む
  private only: number | null = null;  // 読み込むまで覚えておく、凡例で選んだ物
  private sunMap: SunMap | null = null; // 初めて日当たりを出すときに読み込む
  private fine: FineMaps | null = null; // 初めて近づいたときか、細かい標高が要るときに読み込む
  private refining = false;             // それを、いま読み込んでいるところか
  private fieldMap: THREE.Texture | null = null; // 磁場の地図
  private readonly blank = textureOf(null, THREE.RGBAFormat);
  date = 0; // 地球の磁場と、出す印を決める日時
  private readonly turn = new THREE.Matrix4();
  private readonly up = new THREE.Vector3();
  private closed = false;
  private shown = 0;
  private near = false; // 近くまで来たか

  constructor(readonly kind: BodyKind, private readonly small: boolean) {
    this.spec = MAPS[kind];
    const { equator, across = equator, polar, mean } = BODIES[kind];
    this.radius = radiusOf(kind);
    this.figure = new Figure(kind === 'earth' ? 1 : polar / equator, this.spec.graphic, across / equator);
    const { legend = HEIGHT_LEGEND, sphere, hill = 5, bright, dusty, graphic } = this.spec;
    this.rings = kind === 'saturn' || kind === 'uranus' || kind === 'neptune' ? createRings(kind, bright) : null;
    this.magnet = isMagnet(kind) ? kind : null;
    this.layers = [...this.spec.layers, ...(isRocky(kind) ? ['rock', 'era'] as const : []), ...(this.magnet ? ['field'] as const : []), 'sun'];
    const { blank } = this;
    const shape = new THREE.Vector3(1, this.figure.flat, this.figure.wide);
    this.cutaway = new Cutaway(kind, shape);
    this.material = new THREE.ShaderMaterial({
      defines: { RISE: sphere ? 'g' : 'r', ...(kind === 'saturn' ? { RINGS: '' } : {}), ...(isRocky(kind) ? { ROCKS: '' } : {}), ...(FINE[kind] ? { FINE: FINE[kind].toFixed(1) } : {}) },
      uniforms: {
        uMap: { value: blank }, uEast: { value: blank }, uNorth: { value: blank }, uHeight: { value: blank }, uRamp: { value: rampOf(legend.colors) },
        ...this.cutaway.uniforms, uShape: { value: shape }, uRange: { value: new THREE.Vector2(legend.low, legend.high) },
        uSpan: { value: (4 * Math.PI * mean) / HIGH.wide }, uHill: { value: hill }, uShades: { value: this.shades }, uSunSize: { value: 0.005 },
        uSun: { value: new THREE.Vector3(1, 0, 0) }, uEye: { value: new THREE.Vector3() }, uFlat: { value: new THREE.Color().setStyle(FLAT[kind], THREE.LinearSRGBColorSpace) },
        uShown: { value: 0 }, uLayer: { value: 0 }, uSteep: { value: 0 }, uBright: { value: bright },
        uDusty: { value: dusty }, uGraphic: { value: graphic ? 1 : 0 }, uPlain: { value: 0 }, uGrid: { value: 0 },
        uField: { value: blank }, uPoles: { value: rampOf(FIELD_COLORS) }, uCoast: { value: kind === 'earth' ? 1 : 0 }, uTrace: { value: 0 }, uLevel: { value: this.magnet && !magnetOf(this.magnet).crust ? 0.7 : 0 },
        uNodes: { value: null }, uLimits: { value: null }, uFine: { value: 1 }, uDark: { value: 0 }, uNoon: { value: new THREE.Vector2() },
        ...(isRocky(kind) ? { uRock: { value: blank }, uInks: { value: blank }, uTint: { value: blank } } : {}),
        ...(FINE[kind] ? {
          uTile: { value: null }, uCap: { value: null }, uReady: { value: null }, uLean: { value: null }, uCapLean: { value: null },
          uPane: { value: new THREE.Vector4(1, 1, 1, 1) }, uCaps: { value: new THREE.Vector4() }, uNear: { value: 0 },
        } : {}),
        ...(this.rings?.veil ? { uVeil: { value: this.rings.veil }, uReach: { value: this.rings.reach } } : {}),
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
    });
    this.globe = new THREE.Mesh(ball(16), this.material);
    this.globe.onBeforeRender = (renderer, _, camera) => {
      const { uFine, uNoon, uSun, uEye } = this.material.uniforms;
      uFine.value = renderer.getPixelRatio();
      this.fine?.draw(renderer, camera as THREE.PerspectiveCamera);
      if (!this.sunny) return;
      const at = this.up.copy(uSun.value).multiply(shape).normalize().multiply(shape);
      if (uSun.value.dot(at) > uSun.value.dot(uEye.value)) uNoon.value.set(-99, -99); // 向こう側に隠れている
      else {
        at.applyMatrix4(this.group.matrixWorld).project(camera);
        renderer.getDrawingBufferSize(uNoon.value).multiply({ x: 0.5 + 0.5 * at.x, y: 0.5 + 0.5 * at.y });
      }
    };
    this.group.add(this.globe, this.cutaway.mesh);
    if (this.rings) this.group.add(this.rings.group);
    this.group.scale.setScalar(this.radius);
  }

  nameOf(layer: Layer): string {
    return (layer === 'look' && this.spec.blank) || (this.spec.names?.[layer] ?? LAYER_NAMES[layer]);
  }

  // 地球は降りる場所に合わせて回るので、自転を早送りできない。衛星では、惑星の磁力線を見られる
  get views(): readonly (keyof Views)[] {
    return ['names', 'grid', 'plain', ...(this.kind === 'earth' ? [] : ['spin' as const]), ...(this.layer === 'sun' ? ['year' as const] : []), 'inside', ...(isMagnet(homeOf(this.kind)) ? ['field' as const] : []), ...(SITED.includes(this.kind) ? ['craft' as const] : [])];
  }

  get legend(): Legend | null {
    return this.layer === 'height' ? this.spec.legend ?? HEIGHT_LEGEND : this.layer === 'field' ? fieldLegend(this.magnet!) : this.sunny?.legend ?? null;
  }

  // 日当たりの地図。出していないときは null
  private get sunny(): SunMap | null {
    return this.layer === 'sun' ? this.sunMap : null;
  }

  get jumps(): readonly Jump[] | null {
    return this.sunny?.jumps ?? null;
  }

  get about(): string | null {
    if (this.sunny) return this.sunny.about;
    const [south, north] = this.spec.seen?.[this.layer] ?? [-90, 90];
    const unseen = [north < 90 && `北緯${north}°より北`, south > -90 && `南緯${-south}°より南`].filter(Boolean).join('と、');
    return [this.spec.notes?.[this.layer], unseen && `${unseen}は、観測がなく、まわりの明るさで埋めてある`].filter(Boolean).join('。') || null;
  }

  later(from: number, part: number): number | null {
    return this.sunny?.later(from, part) ?? null;
  }

  get keyed(): Keyed | null {
    return this.rock && isBy(this.layer) ? this.rock.keyed : null;
  }

  choose(item: number | null): void {
    if (this.rock) this.rock.choose(item);
    else this.only = item;
  }

  get credit(): string {
    const { spec: { credit }, rock } = this;
    return rock && isBy(this.layer) ? `地質図: USGS、${rock.sheet.by}「${rock.sheet.title}」${rock.sheet.url}。${credit}` : credit;
  }

  // 夜の側も照らして見せる地図か
  get lit(): boolean {
    return SHINY.includes(this.layer);
  }

  // 表面の地図を隠す。雲や夜の光まで描いた地球に、切り口だけを重ねるとき
  set bare(on: boolean) {
    this.globe.visible = !on;
  }

  // 切り開いて取り除いた所の、真ん中の地点。閉じているときは null
  get facing(): Spot | null {
    return this.cutaway.open ? this.figure.spot(this.up.copy(this.cutaway.way).multiply(this.material.uniforms.uShape.value)) : null;
  }

  // 開いている所の、真ん中の経度と、角度の半分(度)。閉じかけている間も
  get gap(): [lon: number, half: number] {
    const { way: { x, z }, half } = this.cutaway;
    return [THREE.MathUtils.radToDeg(Math.atan2(-z, x)), THREE.MathUtils.radToDeg(half)];
  }

  // 内部が見えるように切り開く。true なら、いま機体のいる側へ、地点なら、そこへ向ける。null なら閉じる
  slice(to: Spot | true | null): void {
    if (!to) { this.cutaway.face(null); return; }
    const { uEye, uShape } = this.material.uniforms;
    const way = to === true ? this.up.copy(uEye.value) : this.figure.place(to, this.up);
    way.divide(uShape.value);
    if (this.kind === 'earth') way.y = 0; // 雲や夜の光まで描いた地球(globe.ts)は、経度に沿ってだけ開ける
    this.cutaway.face(way.normalize());
  }

  // その地点が、切り開いて取り除いた所にあるか
  gone(spot: Spot): boolean {
    return this.cutaway.half > 0 && this.cutaway.gone(this.figure.place(spot, this.up).divide(this.material.uniforms.uShape.value));
  }

  // 画面いっぱいに広がるときの、中心から外側の端までの長さ。輪のある惑星では輪の端
  get reach(): number {
    return this.radius * (this.kind === 'saturn' ? 2.27 : 1);
  }

  get ready(): boolean {
    return this.maps.has(this.layer) || this.layer === 'height' || this.base !== this.layer;
  }

  // いまの地図の下に敷く、写真や画像。磁場や日当たりの地図と地質図では、見た目の色の模様を薄く残す
  private get base(): Layer {
    return this.layer === 'field' || this.layer === 'sun' || isBy(this.layer) ? 'look' : this.layer;
  }

  setLayer(layer: Layer): void {
    if (layer !== this.layer) this.only = null;
    this.layer = layer;
    if (isBy(layer)) this.rock?.show(layer);
    this.request(this.near);
  }

  // 地図を取り寄せる。near なら、大きな画像も
  request(near: boolean): void {
    if (this.closed) return;
    this.near ||= near;
    const { kind, spec, layer, base } = this;
    if (spec.layers.includes('height')) {
      this.once('height', () => fetchHeights(kind, this.spec.step ?? 20).then((metres) => {
        if (this.closed) return;
        this.heights = metres;
        const { sphere } = spec;
        const { equator } = BODIES[kind];
        const at = new THREE.Vector3();
        this.material.uniforms.uHeight.value = heightTexture(metres, sphere ? (lat, lon) => this.figure.place({ lat, lon }, at).length() * equator - sphere : undefined);
      }));
    }
    if (spec.steep) this.once('slope', () => this.loadSlopes('-slope-small'));
    if (isBy(layer) && isRocky(kind)) this.once('rock', () => RockMap.load(kind, this.small).then((rock) => {
      if (this.closed) return rock.close();
      this.rock = rock;
      if (isBy(this.layer)) rock.show(this.layer);
      rock.choose(this.only);
      for (const [name, { value }] of Object.entries(rock.uniforms)) this.material.uniforms[name].value = value;
    }));
    if (layer === 'sun') this.once('sun', () => loadDaylight().then(({ SunMap }) => { if (!this.closed) this.sunMap = new SunMap(kind, this.date); }));
    if (base !== 'height' && kind !== 'earth') this.once(base, () => this.loadMap(base, false));
    if (near && FINE[kind]) this.refine();
    if (!near || this.small) return;
    if (spec.steep) this.once('slope-large', () => this.loadSlopes('-slope'));
    if (spec.large.includes(base) && layer !== 'field' && layer !== 'sun') this.once(`${base}-large`, () => this.loadMap(base, true));
  }

  // 細かい地図を使う用意をする。まだ届いていなければ true
  private refine(): boolean {
    this.once('fine', async () => {
      this.refining = true;
      try {
        const { FineMaps } = await import('./fine');
        const { uEye, uShape } = this.material.uniforms;
        if (!this.closed) this.fine = new FineMaps(this.kind, this.small, this.material.uniforms as FineUniforms, uEye.value, uShape.value, this.turn);
      } finally {
        this.refining = false;
      }
    });
    return this.refining;
  }

  // 磁場の地図を、裏で計算させる。地球では、日時が大きく動いたら作り直す
  private chartField(): void {
    const { magnet, date } = this;
    if (!magnet || this.charting || this.epoch === epochOf(magnet, date)) return;
    this.charting = true;
    chartField(magnet, date).then(({ map }) => {
      this.charting = false;
      if (this.closed) return;
      this.fieldMap?.dispose();
      this.epoch = epochOf(magnet, date);
      this.fieldMap = fieldTexture(map.up, map.wide, map.tall, magnetOf(magnet).range);
    }, (error) => {
      console.warn('磁場の地図を作れませんでした', error);
      window.setTimeout(() => { this.charting = false; }, 8000);
    });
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

  // 模様のない、一様な色で描くか。金星の雲とタイタンのもやは、目で見える光ではほとんど一様で、地図のない衛星もある
  private plainly(layer: Layer): boolean {
    return layer === 'look' && this.spec.blank !== undefined;
  }

  private async loadMap(layer: Layer, large: boolean): Promise<void> {
    const { kind } = this;
    if (this.plainly(layer)) {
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

  // eye は宇宙の座標でのカメラの位置。size は太陽の見かけの半径(ラジアン)。plain: 夜の側も照らす。grid: 経緯線を引く。field: 磁力線を描く。craft: 探査機の印を出す。
  // wide と tall は、画面の大きさ(CSSの画素)。zoom は、画面の真ん中での、1ラジアンの長さ(px)
  update(dt: number, sun: THREE.Vector3, eye: THREE.Vector3, size: number, { plain, grid, field, craft, spin, year }: Views, wide: number, tall: number, zoom: number): void {
    const u = this.material.uniforms;
    const { magnet, sunny } = this;
    const charted = this.layer === 'field';
    const map = this.maps.get(this.base);
    const flat = this.plainly(this.layer);
    if (map) u.uMap.value = map.texture;
    if (this.slopes) [u.uEast.value, u.uNorth.value, u.uSteep.value] = [this.slopes[0], this.slopes[1], flat || isPicture(this.layer) ? 0 : this.spec.steep];
    this.fine?.step(dt, this.layer, zoom, !spin && !year);
    const far = this.radius < COARSE * eye.distanceTo(this.group.position);
    const rows = far ? 16 : this.small ? 48 : 80;
    this.globe.geometry = ball(rows);
    this.cutaway.update(dt, rows);
    u.uSunSize.value = size;
    this.shown = Math.min(1, this.shown + (this.ready ? dt * 1.6 : 0));
    u.uShown.value = flat ? 0 : this.shown;
    if (charted) this.chartField();
    const rocky = this.rock !== null && isBy(this.layer);
    if (sunny) {
      sunny.update(this.date);
      [u.uNodes.value, u.uLimits.value, u.uDark.value] = [sunny.size, sunny.limits, Number(sunny.dark)];
    }
    if (!sunny === 'SUNLIT' in this.material.defines) { // 日当たりを塗る計算は、使うときだけ加える
      this.material.defines = { ...this.material.defines, SUNLIT: '' };
      if (!sunny) delete this.material.defines.SUNLIT;
      this.material.needsUpdate = true;
    }
    u.uField.value = sunny?.texture ?? this.fieldMap ?? this.blank;
    u.uPoles.value = rampOf(sunny?.colors ?? FIELD_COLORS);
    u.uLayer.value = rocky ? 3 : sunny || (charted && this.epoch) ? 2 : this.layer === 'height' && this.heights ? 1 : 0;
    u.uTrace.value = (charted || rocky || sunny) && map && !this.plainly('look') && !this.slopes ? (rocky ? 0.8 : 0.35) * this.shown : 0; // 起伏の陰影がある天体では、模様は残さない
    const ease = 1 - Math.exp(-6 * dt);
    u.uPlain.value += ((plain || this.lit ? 1 : 0) - u.uPlain.value) * ease;
    u.uGrid.value += ((grid ? 1 : 0) - u.uGrid.value) * ease;
    this.group.updateMatrixWorld();
    this.turn.copy(this.group.matrixWorld).invert();
    u.uSun.value.copy(sun).transformDirection(this.turn);
    u.uEye.value.copy(eye).applyMatrix4(this.turn);
    this.rings?.update(u.uSun.value, u.uEye.value, u.uPlain.value);
    if (!this.marks && craft && SITED.includes(this.kind)) {
      this.marks = new CraftMarks(this.kind, this.figure, u.uEye as THREE.IUniform<THREE.Vector3>);
      this.group.add(this.marks.group);
    }
    this.marks?.update(dt, craft, this.date, zoom / Math.sqrt(Math.max(1e-6, u.uEye.value.lengthSq() - 1)), (spot) => this.gone(spot), wide, tall);
    this.fielded = charted ? 'map' : field && this.views.includes('field') ? 'lines' : null;
    if (!magnet || !(field || this.fieldLines)) return;
    if (!this.fieldLines) {
      this.fieldLines = new FieldLines(magnet, this.figure, u.uEye as THREE.IUniform<THREE.Vector3>, this.small);
      this.group.add(this.fieldLines.group);
    }
    const { half, way } = this.cutaway; // 切り開いているときは、切り口の前の線を薄くする
    const bare = Math.min(1, 2 * half) * THREE.MathUtils.smoothstep(way.dot(u.uEye.value) / u.uEye.value.length(), 0, 0.5);
    this.fieldLines.update(dt, field, bare, this.date, wide, tall);
  }

  find(spot: Spot, eye: THREE.Vector3, out: THREE.Vector3): number {
    const { matrixWorld } = this.group;
    const lost = this.gone(spot);
    this.up.copy(this.figure.place(spot, out)).transformDirection(matrixWorld);
    out.applyMatrix4(matrixWorld);
    return lost ? -1 : (this.up.dot(eye) - this.up.dot(out)) / eye.distanceTo(out);
  }

  // そこの標高と、磁場の地図か磁力線を出しているときの磁場と、地質図を出しているときの単元と、日当たりの地図を出しているときの日の当たり方
  private reading(spot: Spot): Pick<Readout, 'lat' | 'lon' | 'height' | 'grain' | 'field' | 'rock' | 'sun'> {
    const field = this.fielded && this.magnet ? magnetismOf(this.magnet, this.date) : null;
    const { sunny, up } = this;
    if (sunny) this.figure.axes(spot, up, new THREE.Vector3());
    const height = this.fine?.sample(spot, 0) ?? this.rough(spot);
    return {
      ...spot, height: height && height.height, ...(FINE[this.kind] ? { grain: [this.pixelAt(spot), height && height.grain] as const } : {}), ...(field ? { field: { ...field.at(spot), unit: unitOf(field.kind) } } : {}),
      ...(this.rock && isBy(this.layer) ? { rock: this.rock.at(spot) } : {}), ...(sunny ? { sun: sunny.at(up, this.material.uniforms.uSun.value) } : {}),
    };
  }

  aim(eye: THREE.Vector3, way: THREE.Vector3, reach = 0): Readout | null {
    const from = eye.clone().applyMatrix4(this.turn);
    const dir = way.clone().transformDirection(this.turn);
    const site = reach ? this.marks?.near(from, dir, reach) : null;
    if (site) return { ...this.reading(site.spot), at: site.at.clone().applyMatrix4(this.group.matrixWorld), craft: site.one, note: crafts()!.knownText(site.one) };
    const shape = this.material.uniforms.uShape.value as THREE.Vector3;
    const [o, d] = [from.clone().divide(shape), dir.clone().divide(shape)];
    const [a, b, c] = [d.dot(d), o.dot(d), o.dot(o) - 1];
    const root = b * b - a * c;
    if (root < 0) return null;
    const steps = (-b - Math.sqrt(root)) / a;
    if (steps < 0) return null;
    const at = from.addScaledVector(dir, steps);
    if (this.cutaway.half > 0 && this.cutaway.gone(at.clone().divide(shape))) {
      const inside = this.cutaway.hit(o, d, steps);
      if (!inside) return null; // 取り除いた所を、通り抜ける
      at.copy(o).multiply(shape);
      return { ...this.figure.spot(at), height: null, at: at.applyMatrix4(this.group.matrixWorld), inside };
    }
    const spot = this.figure.spot(at);
    const { fielded, magnet } = this;
    const field = fielded && magnet ? magnetismOf(magnet, this.date) : null;
    const note = [this.sunny?.note, this.unseen(spot) ? 'ここは観測がなく、まわりの明るさで埋めてある' : this.spec.notes?.[this.layer], !fielded ? '' : (fielded === 'map' ? '' : '磁力線の橙は上向き、青は下向き。')
      + (field ? noteOf(field) : magnet ? '' : `描いているのは${BODIES[homeOf(this.kind)].name}の磁力線で、${BODIES[this.kind].name}が自分で作る磁場は、見つかっていない`),
    reach && this.marks?.hint(spot)].filter(Boolean).join('。');
    return { ...this.reading(spot), at: at.clone().applyMatrix4(this.group.matrixWorld), ...(note ? { note } : {}) };
  }

  // 極の近くの、観測のない所か
  private unseen({ lat }: Spot): boolean {
    const [south, north] = this.spec.seen?.[this.layer] ?? [-90, 90];
    return lat < south || lat > north;
  }

  // その地点で見ている写真や地図の、1画素の長さ(m)。色分けの地図や、別に描いている地球では null
  private pixelAt(spot: Spot): number | null {
    const { layer, kind } = this;
    const image = this.maps.get(layer)?.texture.image as ImageBitmap | undefined;
    if (!this.spec.layers.includes(layer) || layer === 'height' || this.plainly(layer) || this.unseen(spot) || !image) return null;
    return this.fine?.pixelAt(spot) ?? (2000 * Math.PI * BODIES[kind].equator) / image.width;
  }

  // 照準の先の層を明るくし、印を大きくし、標高を細かく読めるようにする。毎フレーム呼ぶ
  pick(at: Readout | null): void {
    this.fine?.dwell(at?.inside ? null : at);
    this.cutaway.pick(at?.inside?.shell ?? null);
    this.marks?.pick(at?.craft ?? null);
  }

  get sites(): readonly { one: Mission; spot: Spot }[] {
    return this.marks?.seen ?? [];
  }

  // 磁場の軸の端と、日当たりの境と、切り口に見えている層。名前を置く所は、手前に何もない所だけ
  parts(eye: THREE.Vector3): readonly Part[] {
    const shape = this.material.uniforms.uShape.value as THREE.Vector3;
    const { matrixWorld } = this.group;
    const clear = (spot: THREE.Vector3) => {
      const to = spot.clone().applyMatrix4(matrixWorld);
      const front = this.aim(eye, to.clone().sub(eye).normalize());
      return !front || front.at.distanceTo(eye) > to.distanceTo(eye);
    };
    const ends: Part[] = (this.fieldLines?.ends ?? []).map(({ title, color, spots }) => ({
      title, color, drop: 24, spots: spots.filter(clear).map((spot) => (out: THREE.Vector3) => { out.copy(spot).applyMatrix4(matrixWorld); }),
    }));
    const { uSun, uEye } = this.material.uniforms;
    for (const { title, color, aside, spots } of this.sunny?.marks(uSun.value, uEye.value, shape) ?? []) {
      const seen = spots.filter((spot) => this.find(this.figure.spot(spot), eye, new THREE.Vector3()) > 0.2);
      ends.push({ title, color, aside, drop: 18, spots: seen.map((spot) => (out: THREE.Vector3) => { out.copy(spot).applyMatrix4(matrixWorld); }) });
    }
    if (!this.cutaway.half) return ends;
    return ends.concat(this.cutaway.labels().map(({ title, color, spots }) => ({
      title, color,
      spots: spots.map((spot) => spot.multiply(shape)).filter((spot) => {
        const to = spot.clone().applyMatrix4(matrixWorld);
        const seen = this.aim(eye, to.clone().sub(eye).normalize());
        return seen?.inside && seen.at.distanceTo(to) < 0.02 * this.radius;
      }).map((spot) => (out: THREE.Vector3) => { out.copy(spot).applyMatrix4(matrixWorld); }),
    })));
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

  // 細かい標高は、値を使う間隔が、全球の標高の升目より狭いときだけ使う。まだなければ、取り寄せる
  sample(spot: Spot, grain: number): Sample | null {
    const rough = this.rough(spot);
    if (!rough || !FINE[this.kind] || grain > 0.7 * rough.grain) return rough;
    return this.fine?.sample(spot, grain) ?? { ...rough, waits: this.fine ? this.fine.want(spot) : this.refine() };
  }

  // 全球の標高の升目から読んだ値
  rough({ lat, lon }: Spot): Sample | null {
    const height = this.heightAt(lat, lon);
    return height === null ? null : { height, grain: (2000 * Math.PI * BODIES[this.kind].equator) / HIGH.wide };
  }

  // 細かい地図を、取り寄せている途中か
  get busy(): boolean {
    return this.fine?.busy ?? false;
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
    this.fieldMap?.dispose();
    this.sunMap?.close();
    this.material.dispose();
    this.fieldLines?.close();
    this.marks?.close();
    this.rock?.close();
    this.fine?.close();
    this.cutaway.close();
    this.rings?.close();
    this.group.removeFromParent();
  }
}

// 地図を読み込むまでの、およその色。一様な色で描く天体は、この色のまま見せる。作り方は tools/planets/moonmaps.py
const FLAT: Record<BodyKind, string> = {
  mercury: '#6b6560', venus: '#b9ab8d', earth: '#3f5f86', moon: '#6a6865', mars: '#96694a',
  jupiter: '#b3aa95', saturn: '#b5a481', uranus: '#86b4bd', neptune: '#7aa9c6',
  phobos: '#bab8ae', deimos: '#bab8ae', io: '#baab8e', europa: '#bab5ab', ganymede: '#bab6ae', callisto: '#bab6aa',
  mimas: '#b8b9ba', enceladus: '#b8baba', tethys: '#bab7b6', dione: '#b9bab8', rhea: '#bab8b7', titan: '#dcb372', iapetus: '#bababa',
  miranda: '#bababa', ariel: '#bababa', umbriel: '#bababa', titania: '#bababa', oberon: '#bababa', triton: '#babab0',
};
