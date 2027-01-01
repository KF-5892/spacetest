import * as THREE from 'three';
import { Column } from '../../giantair';
import type { Giant } from '../../giantair';
import { BODIES } from '../../sky/bodies';
import { figureOf } from '../../sky/geodesy';
import { planetAt, poleAt } from '../../sky/orbits';
import { number } from '../../ui/words';
import type { Charted, Layer, Legend, Readout, Spot, Views } from '../charted';
import type { MappedGlobe } from '../mapped';
import { createRings } from '../rings';
import type { Rings } from '../rings';
import { ViewWedge } from '../scatter';
import { bend, unbend } from '../site/plane';
import type { Detail, Landmark, Pose, Surface } from '../surface';
import { buildCloudTiles, TILE } from './cloudtile';
import type { CloudTiles } from './cloudtile';
import { Deck } from './deck';
import type { DeckPlan } from './deck';
import { createHazeSky } from './haze';
import { OvalPlane } from './plane';
import type { GiantPlace } from './places';

// ============================================================
// 木星・土星・天王星・海王星の大気に降りて、雲の間を飛ぶ(FR-76)
//  - 地面はない。y は、気圧が 1,000 hPa になる高さを0とする(m)。気温の値がある、いちばん深い所まで降りられる
//  - 雲の層は、観測された気圧の高さに置く。形は、計算で作った模様(cloudtile.ts)
//  - 大きさは実際のまま。雲から離れるほど速く飛ぶ
// ============================================================

type Color = THREE.Vector3Tuple;

interface Look {
  glow: Color; // 厚い空気の明るさ
  deep: Color; // 真下を見ると、その何分の1の暗さになるか。1を引いた値
  soak: Color; // メタンが光を吸う強さ。1,000 hPa の高さでの、1 mあたり
  dust: number; // 霞の濃さ。1,000 hPa の高さでの、1 mあたり
  bright: number;
  credit: string;
}

const HUBBLE = '地図: NASA/ESA/STScI(ハッブル宇宙望遠鏡 OPAL)';
const LOOKS: Record<Giant, Look> = {
  jupiter: { glow: [0.64, 0.72, 0.82], deep: [22, 13, 6], soak: [0, 0, 0], dust: 0.6e-6, bright: 1, credit: HUBBLE },
  saturn: { glow: [0.84, 0.77, 0.64], deep: [5, 6.5, 9], soak: [0, 0, 0], dust: 1.4e-6, bright: 1, credit: HUBBLE },
  uranus: { glow: [0.34, 0.74, 0.84], deep: [30, 5, 3.4], soak: [22e-6, 1.6e-6, 0], dust: 1.5e-6, bright: 1, credit: HUBBLE },
  neptune: { glow: [0.2, 0.58, 0.86], deep: [36, 6, 3], soak: [28e-6, 2.4e-6, 0], dust: 1.1e-6, bright: 1, credit: HUBBLE },
};

const SPREAD: Color = [5.7e-32, 9.55e-32, 1.88e-31]; // 水素の分子1個が、赤・緑・青の光を散らす強さ(m2)。屈折率から計算した
const INFRARED = 1.6e-32; // 同じく、メタンの波長で
const PLANS: Record<Detail, DeckPlan> = {
  full: { half: 64, fine: 60, cell: 80, shadows: 4 },
  coarse: { half: 48, fine: 44, cell: 110, shadows: 3 },
  lite: { half: 40, fine: 36, cell: 130, shadows: 2 },
};
const LEEWAY = 1000;   // いちばん深い所の下に取る余裕(m)
const ROOM = 4800;     // 雲に近づいても、これより遅くはしない
const EDGE = 0.3;      // 中心から、惑星の半径のこの割合まで飛べる
const DIM = 0.5;       // 1つの雲の層を抜けて届く光の割合
const EYES = 0.42;     // 暗い所ほど明るく見せる度合い。0なら、そのまま
const FOG = 1 / 140;   // 雲の中の、もやの濃さ(1 mあたり)
const BUMPS = 9000;    // 雲の凹凸の高さの、おおよその最大(m)。見える果てまでの距離に足す
const DENSE = 0.35;    // 雲の濃さがこれより小さい所は、切れ目とみなす
const FAR = 1.7;       // 目印は、降りた直後の高さから雲までの深さの、何倍離して置くか
const AWAY = 1.5;      // 機体が、いちばん遠い目印までの距離の何倍離れたら、目印を置き直すか
const LINES = [10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01]; // 経緯線の間隔(度)
const RING = { far: 1.74, turn: 0.7 }; // 輪の目印を付ける所。中心からの距離(赤道半径の何倍か)と、機体の経度から東へ回った角度(ラジアン)
// メタンが吸う波長(木星と土星は0.889 µm、天王星と海王星は0.845 µm)で見たときの、空気の明るさと、光の吸い方。厚さ数 kmの空気で、下の雲が見えなくなる
const DARK: Look = { glow: [0.13, 0.13, 0.13], deep: [5, 5, 5], soak: [9e-5, 9e-5, 9e-5], dust: 0, bright: 1, credit: HUBBLE };

// 深いほど、空気に散らされて暗くなる。bar は気圧
const murk = (bar: number) => 1 / (1 + 0.09 * Math.max(0, bar - 1));

const { clamp, degToRad, radToDeg, smoothstep } = THREE.MathUtils;
const WHITE = new THREE.Vector3(1, 1, 1);

// 雲の模様。どの場所でも同じ物を使う
let tiles: CloudTiles | null = null;
let sheets: { puffs: THREE.DataTexture; flow: THREE.DataTexture } | null = null;
let working = false;

function prepareTiles(): void {
  if (working) return;
  working = true;
  const worker = new Worker(new URL('./cloudtile.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<CloudTiles>) => {
    worker.terminate();
    tiles = e.data;
  };
  worker.onerror = () => {
    worker.terminate();
    tiles = buildCloudTiles();
  };
}

function sheetOf(data: Uint8Array<ArrayBuffer>): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, TILE, TILE, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export function createGiant(renderer: THREE.WebGLRenderer, place: GiantPlace, globe: () => MappedGlobe | undefined, date: () => number, detail: () => Detail): Surface {
  const group = new THREE.Group();
  group.visible = false;
  const plane = new OvalPlane(place.body, place.centre);
  const column = new Column(place.body, place.centre.lat);
  const land = column.low - LEEWAY;
  let open: Opened | null = null;

  return {
    id: place.id,
    kind: place.body,
    label: place.label,
    credit: LOOKS[place.body].credit,
    group,
    sunDir: null,
    sea: false,
    wide: true,
    ceiling: column.high - land,
    bottom: `${column.air.known < column.air.rows[column.air.rows.length - 1][0] ? '気温のデータ' : '探査機が測った気温'}は、ここまでです`,
    cruise: 0,
    get range() {
      return open?.range ?? [1, 1e6];
    },
    get landmarks() {
      return open?.landmarks ?? [];
    },
    get chart() {
      return open?.built ? open : null;
    },
    get ready() {
      return open?.built ?? false;
    },
    prepare() {
      prepareTiles();
      const map = globe();
      if (!open && map) open = new Opened(renderer, place, plane, column, map, date, group, PLANS[detail()]);
      open?.prepare();
    },
    close() {
      open?.close();
      open = null;
    },
    heightAt: () => land,
    clearance: () => LEEWAY,
    room: (pos) => open?.room(pos) ?? ROOM,
    drawn: (pos, eye, out) => (pos.distanceTo(eye) > 1e7 ? out.copy(pos) : bend(plane.radius, eye, pos.x, pos.z, pos.y, out).add(eye)), // 輪のように遠い物は、そのままの向きに見える
    strayed: ({ x, z }) => Math.hypot(x, z) > EDGE * plane.radius,
    over: ({ x, z }) => plane.degrees(x, z),
    locate: (spot) => plane.at(spot),
    wrap: () => {},
    keepOffWalls: () => {},
    spawn(): Pose {
      const pos = new THREE.Vector3(0, 1000 * place.start.km, 0);
      const [way, tilt] = [degToRad(place.start.way), degToRad(place.start.tilt)];
      return { pos, look: new THREE.Vector3(Math.sin(way) * Math.cos(tilt), Math.sin(tilt), -Math.cos(way) * Math.cos(tilt)).multiplyScalar(1e5).add(pos) };
    },
    follow(camera) {
      open?.follow(camera);
    },
    hear: () => ({}),
    sense: ({ y }) => {
      const log = column.log(y);
      const hpa = Math.exp(log);
      return { zone: place.body, celsius: column.kelvin(log) - 273.15, hpa, when: hpa <= column.air.known ? '観測値' : '計算値', at: Math.log10(hpa) };
    },
  };
}

class Opened implements Charted {
  readonly unit = 0.001;
  readonly layers = ['look', 'deep'] as const;
  readonly views: readonly (keyof Views)[] = ['grid'];
  readonly legend: Legend | null = null;
  layer: Layer = 'look';
  grid = false;
  built = false;
  range: [near: number, far: number] = [1, 1e6];
  landmarks: Landmark[] = [];

  private readonly decks: Deck[] = [];
  private uniforms: Record<string, THREE.IUniform> = {};
  private sky: ReturnType<typeof createHazeSky> | null = null;
  private rings: Rings | null = null;
  private readonly view = new ViewWedge();
  private readonly look: Look;
  private readonly sun = new THREE.Vector3(); // 太陽の向き。惑星に固定した座標で
  private readonly up = new THREE.Vector3();
  private readonly north = new THREE.Vector3();
  private readonly east = new THREE.Vector3();
  private readonly spot = new THREE.Vector3();
  private map: THREE.Texture | null = null;
  private reach = 0; // 見える果てまでの距離
  private facing: { deck: Deck; under: boolean } | null = null; // いま見えている雲の面
  private readonly anchor = new THREE.Vector3(Infinity, 0, 0); // 目印を置いたときの、機体の位置
  private away = 0; // そこからこれだけ離れたら、目印を置き直す(m)
  private readonly ring: Landmark = { name: '土星の輪', pos: new THREE.Vector3(), from: new THREE.Vector3() }; // どこからでも見えるので、解説カードは付けない
  private last = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly place: GiantPlace, private readonly plane: OvalPlane, private readonly column: Column,
    private readonly globe: MappedGlobe, private readonly date: () => number, private readonly group: THREE.Group, private readonly plan: DeckPlan) {
    this.look = LOOKS[place.body];
    if (place.body === 'saturn') this.rings = createRings('saturn', 1);
  }

  get kind() {
    return this.place.body;
  }

  prepare(): void {
    if (this.built) return;
    const map = this.globe.sheet('look');
    if (!tiles || !map) return;
    sheets ??= { puffs: sheetOf(tiles.puffs), flow: sheetOf(tiles.flow) };
    this.renderer.initTexture(sheets.puffs);
    this.renderer.initTexture(sheets.flow);
    this.build(tiles, sheets, map);
  }

  private build(data: CloudTiles, { puffs, flow }: NonNullable<typeof sheets>, map: THREE.Texture): void {
    const { place, plane, column, look, group, rings } = this;
    this.map = map;
    const date = place.sun.date ?? this.date();
    const pole = poleAt(place.body, date);
    const tilt = -planetAt(place.body, date).normalize().dot(pole); // 太陽の真下の緯度の、正弦
    const lon = degToRad(place.centre.lon - place.sun.turn);
    const flat = Math.sqrt(1 - tilt * tilt);
    this.sun.set(flat * Math.cos(lon), tilt, -flat * Math.sin(lon));

    const { equator, polar } = BODIES[place.body];
    this.uniforms = {
      uPuffs: { value: puffs }, uFlow: { value: flow }, uMap: { value: map }, uBright: { value: look.bright },
      uRadius: { value: plane.radius }, uFall: { value: 1 }, uThin: { value: new THREE.Vector3() }, uSun: { value: new THREE.Vector3() },
      uGlow: { value: new THREE.Vector3() }, uDeep: { value: new THREE.Vector3(...look.deep) }, uShine: { value: 1 },
      uFog: { value: new THREE.Vector2() }, uFogAt: { value: new THREE.Vector4() }, uMist: { value: new THREE.Vector4() }, uHere: { value: new THREE.Vector2() },
      uLines: { value: new THREE.Vector3(0, 1, 1) }, uGrey: { value: 0 },
      uSunSize: { value: 0.00465 / planetAt(place.body, date).length() },
      uCentre: { value: new THREE.Vector4(Math.sin(plane.turned), Math.cos(plane.turned), degToRad(place.centre.lat), plane.wider) },
      uBend: { value: new THREE.Vector4(...plane.bend, degToRad(place.centre.lon)) },
      uTone: { value: rings?.tone ?? null }, uVeil: { value: rings?.veil ?? null }, uReach: { value: new THREE.Vector3(...(rings ? [rings.reach.x, rings.reach.y] : [1, 1]), polar / equator) },
      uPole: { value: new THREE.Vector3() }, uHome: { value: new THREE.Vector3() },
    };
    const gap = place.gap ? { at: plane.at(place.gap.at), reach: place.gap.reach.map((km) => 1000 * km) as [number, number] } : null;
    place.decks.forEach((spec, i) => {
      const heights = [column.height(spec.bars[0]), column.height(spec.bars[1])] as const;
      const far = Math.sqrt(2 * plane.radius * (column.high - heights[1]));
      const roof = this.decks[i - 1];
      const deck = new Deck(spec, heights, i + 1, gap, roof && !roof.whole ? roof : null, data, this.plan, far, this.uniforms);
      this.decks.push(deck);
      group.add(...deck.faces);
    });
    group.add(this.sky = createHazeSky(this.uniforms, rings !== null));
    this.built = true;
  }

  // ---- 飛行 ----

  // いちばん近い雲までの距離。雲の切れ目では、そこにある層を数えない
  room({ x, y, z }: THREE.Vector3): number {
    let room = y - this.column.low + ROOM;
    for (const deck of this.decks) {
      const { body, top, base } = deck.at(x, z);
      const off = Math.min(Math.abs(y - top), Math.abs(y - base));
      room = Math.min(room, off / smoothstep(body, 0, 0.3));
    }
    return Math.max(ROOM, room);
  }

  follow(camera: THREE.PerspectiveCamera): void {
    const { decks, uniforms: u, plane, column, view, place } = this;
    const methane = this.layer === 'deep' ? this.globe.sheet('deep') : null; // 届くまでは、見た目の色のまま
    const look = methane ? DARK : this.look;
    u.uMap.value = methane ?? this.map;
    u.uDeep.value.set(...look.deep);
    u.uGrey.value = methane ? 1 : 0;
    decks.forEach((deck, i) => { deck.uniforms.uMono.value = methane ? 1 / (1 + 3 * i) : 0; });
    const { position: eye } = camera;
    const { x, y, z } = eye;
    view.update(camera, this.plan !== PLANS.full);
    const log = column.log(y);
    const bar = Math.exp(log) / 1000;

    // その場所での、太陽と北極の向き
    const spot = plane.degrees(x, z);
    this.axes(spot, this.up, this.north);
    const { up, north } = this;
    const figure = figureOf(place.body);
    const [bodyUp, bodyNorth] = [new THREE.Vector3(), new THREE.Vector3()];
    figure.axes(spot, bodyUp, bodyNorth);
    const bodyEast = new THREE.Vector3().crossVectors(bodyNorth, bodyUp);
    this.east.crossVectors(north, up);
    const toLocal = (v: THREE.Vector3, out: THREE.Vector3) => {
      const [e, n, h] = [v.dot(bodyEast), v.dot(bodyNorth), v.dot(bodyUp)];
      return out.set(0, 0, 0).addScaledVector(this.east, e).addScaledVector(north, n).addScaledVector(up, h);
    };
    toLocal(this.sun, u.uSun.value);
    toLocal(new THREE.Vector3(0, 1, 0), u.uPole.value);
    const home = figure.place(spot, new THREE.Vector3()).addScaledVector(bodyUp, y / 1000 / BODIES[place.body].equator);
    toLocal(home, u.uHome.value);

    // 上にある雲の層を抜けて届く光。暗い所では、目が慣れた分だけ明るく見せる
    const layers = decks.map((deck) => ({ deck, at: deck.at(x, z), shade: deck.shade(x, z), light: 1, sun: 1, tint: new THREE.Vector3() }));
    let [light, sun] = [1, 1];
    const [tint, hue] = [new THREE.Vector3(1, 1, 1), new THREE.Vector3(1, 1, 1)]; // 下の層に届く光と、カメラの所の光の色
    const dye = new THREE.Vector3();
    let [day, shine] = [murk(bar), 1]; // カメラの所の明るさと、日ざし
    for (const layer of layers) {
      const { at, shade } = layer;
      [layer.light, layer.sun] = [light, sun];
      layer.tint.copy(tint);
      const sunk = smoothstep(at.top - y, 0, Math.max(3000, at.top - at.base)); // カメラが、その層をどこまで抜けたか
      day *= 1 - sunk * shade * (1 - DIM);
      shine *= 1 - sunk * shade;
      light *= 1 - shade * (1 - DIM);
      sun *= 1 - shade;
      const [red, green, blue, own] = layer.deck.spec.paint;
      dye.set(red, green, blue).multiplyScalar(1 / Math.max(red, green, blue));
      dye.set(Math.sqrt(dye.x), Math.sqrt(dye.y), Math.sqrt(dye.z));
      hue.multiply(new THREE.Vector3(1, 1, 1).lerp(dye, own * shade * sunk));
      tint.multiply(dye.lerpVectors(WHITE, dye, own * shade));
    }
    const eyes = day ** -EYES;

    const wet = methane && place.body !== 'uranus' && place.body !== 'neptune' ? 1 : smoothstep(bar, 0.6, 1.4); // 天王星と海王星のメタンは、上のほうでは凍って落ちるので少ない
    const scatter = (i: number) => column.thick(methane ? INFRARED : SPREAD[i]) / column.fall(Math.log(1000)) + look.dust;
    const thin = [0, 1, 2].map((i) => scatter(i) + look.soak[i] * wet);
    u.uThin.value.set(...thin).multiplyScalar(bar);
    u.uFall.value = column.fall(log);
    u.uShine.value = shine;
    u.uGlow.value.set(...look.glow).multiplyScalar(eyes * day * (0.6 + 0.4 * shine)).multiply(hue);
    u.uHere.value.set(spot.lon / 360 + 0.5, 0.5 - spot.lat / 180);

    // 雲の中
    u.uFog.value.set(0, 0);
    for (const { deck: { spec }, at, light: above } of layers) {
      const thick = smoothstep(Math.min(at.top - y, y - at.base), -900, 200) * smoothstep(at.body, 0.05, 0.6) * (1 - Math.exp(-spec.thick[1]));
      if (thick * thick * FOG <= u.uFog.value.y) continue;
      const rise = clamp((y - at.base) / Math.max(1, at.top - at.base), 0, 1);
      u.uFog.value.set(0.9 * eyes * murk(spec.bars[0] / 1000) * above * (DIM + (1 - DIM) * rise), thick * thick * FOG);
      u.uMist.value.set(...spec.paint);
      if (methane) u.uMist.value.w = 0;
    }
    const drift = [1 / 11000, 1 / 4300];
    u.uFogAt.value.set(...drift.flatMap((k) => [(x + 0.7 * y) * k, (z - 0.4 * y) * k].map((v) => v - Math.floor(v))));

    const [from, to] = this.gaze(y, layers);
    let near = 2e4;
    const ground = decks[to].top;
    layers.forEach(({ deck, at, light: lit, sun: sunny, tint: color }, i) => {
      deck.place(eye);
      const [above, under] = [y > at.top, y < at.base];
      if (i < from || i > to || (!above && !under && at.body > 0.9)) return deck.hide();
      const off = Math.max(200, above ? y - at.top : at.base - y);
      near = Math.min(near, off);
      deck.show(above, under, off, -off / 1e6); // 遠い層から順に描く
      const between = decks[above ? i - 1 : i + 1];
      deck.shield(between && (above ? y > between.top : y < between.base) ? (between.top + between.base) / 2 : null);
      const dark = eyes * murk(deck.spec.bars[0] / 1000);
      const roofed = decks[i - 1] && !decks[i - 1].whole ? layers[i - 1].sun : sunny; // すぐ上の層の影は、シェーダで落とす
      deck.follow(eye, off, this.horizon(off) + this.horizon(above ? 0 : Math.max(0, y - ground)), view, { sun: dark * roofed, sky: dark * (lit - 0.5 * sunny), passed: dark * lit * DIM * 1.1, tint: color });
    });
    this.range = [clamp(0.05 * near, 60, 2000), 2.4 * Math.sqrt(2 * plane.radius * (column.high - column.low))];
    this.sky?.position.copy(eye);

    const now = performance.now();
    const lines: THREE.Vector3 = u.uLines.value;
    lines.x += ((this.grid ? 1 : 0) - lines.x) * (1 - Math.exp(-6 * Math.min(0.1, (now - this.last) / 1000)));
    if (!this.grid && lines.x < 0.002) lines.x = 0;
    this.last = now;
    const span = radToDeg((1.2 * near) / plane.radius);
    lines.y = lines.z = LINES.find((degrees) => degrees <= span) ?? LINES[LINES.length - 1];

    if (Math.hypot(x - this.anchor.x, z - this.anchor.z) > this.away) this.mark(eye);
    if (this.rings) this.markRing(eye, u.uHome.value, u.uPole.value);
  }

  // 高さ y から見える層の範囲。すき間のない層の向こうは、描かない。いま見えている雲の面と、見える果てまでの距離も決める
  private gaze(y: number, layers: readonly { deck: Deck; at: ReturnType<Deck['at']> }[]): [from: number, to: number] {
    let [from, to] = [0, layers.length - 1];
    layers.forEach(({ deck, at }, i) => {
      if (!deck.whole) return;
      if (y <= at.top) from = Math.max(from, i);
      if (y >= at.base) to = Math.min(to, i);
    });
    const below = layers.find(({ deck, at }) => y > at.top && (deck.whole || at.body > DENSE))?.deck;
    const { deck, at } = layers[to];
    this.facing = below ? { deck: below, under: false } : { deck, under: y < at.base };
    this.reach = this.horizon(Math.max(0, y - deck.top)) + this.horizon(0);
    return [from, to];
  }

  // h だけ下の雲の、見える果てまでの距離
  private horizon(h: number): number {
    return Math.sqrt(2 * this.plane.radius * (h + BUMPS));
  }

  // ---- 目印 ----

  // 雲の層ごとに1つ。層は果てしなく続くので、機体の近くの、雲のある所を選ぶ。降りた直後に、どれも画面に入る向きと距離にする
  private mark({ x, z }: THREE.Vector3): void {
    const { decks, place: { body, start, last }, plane, column, rings } = this;
    this.anchor.set(x, 0, z);
    this.landmarks = rings ? [this.ring] : [];
    const away = (deck: Deck) => FAR * (1000 * start.km - deck.top);
    this.away = AWAY * away(decks[decks.length - 1]);
    decks.forEach((deck, i) => {
      const roof = decks[i - 1];
      const up = clamp(0.4 * ((roof?.base ?? Infinity) - deck.top), 3500, 9000); // 上の層との間から見下ろす
      const far = away(deck);
      const tries = Array.from({ length: 24 }, (_, k) => {
        const way = degToRad(start.way + 17 * (i - (decks.length - 1) / 2) + 15 * Math.ceil(k / 2) * (k % 2 ? 1 : -1));
        const [east, south] = [Math.sin(way), -Math.cos(way)];
        return { east, south, ...deck.at(x + far * east, z + far * south) };
      });
      const spot = tries.find(({ body: dense }) => dense > 0.7) ?? tries.reduce((a, b) => (b.body > a.body ? b : a));
      if (spot.body < DENSE) return; // このあたりには、この雲がない
      const { east, south, top } = spot;
      const back = { x: x + (far - 2.6 * up) * east, z: z + (far - 2.6 * up) * south };
      const high = Math.max(top, deck.at(back.x, back.z).top) + up;
      const pos = new THREE.Vector3(x + far * east, top, z + far * south);
      const from = new THREE.Vector3(back.x, roof ? Math.min(high, roof.at(back.x, back.z).base - 1500) : high, back.z);
      this.landmarks.push({ name: deck.spec.name, card: `${BODIES[body].name}の${deck.spec.name}`, pos, from });
    });
    if (last) {
      const { x: east, z: south } = plane.at(last.at);
      const deep = column.height(last.hpa);
      this.landmarks.push({ name: last.name, pos: new THREE.Vector3(east, deep, south), from: new THREE.Vector3(east + 9000, deep + 4000, south + 9000) });
    }
  }

  // 輪の、南東の空に見える所。home は、惑星の中心から見た機体の位置(赤道半径を1とする)
  private markRing(eye: THREE.Vector3, home: THREE.Vector3, pole: THREE.Vector3): void {
    const { ring: { pos, from } } = this;
    const out = this.spot.copy(home).addScaledVector(pole, -home.dot(pole)).normalize();
    pos.crossVectors(pole, out).multiplyScalar(Math.sin(RING.turn)).addScaledVector(out, Math.cos(RING.turn)).multiplyScalar(RING.far).sub(home);
    pos.multiplyScalar(1000 * BODIES.saturn.equator).add(eye);
    from.copy(eye); // 選んだら、その場で向きだけを変える
  }

  close(): void {
    for (const deck of this.decks) deck.close();
    this.sky?.material.dispose();
    this.rings?.close();
    this.group.clear();
  }

  // ---- 地図の道具 ----

  get credit(): string {
    return this.look.credit;
  }

  nameOf(layer: Layer): string {
    return this.globe.nameOf(layer);
  }

  setLayer(layer: Layer): void {
    this.layer = layer;
  }

  request(): void {}

  // いま見えている雲の面の上の位置
  find(spot: Spot, eye: THREE.Vector3, out: THREE.Vector3): number {
    const { plane, decks } = this;
    if (!this.facing) this.gaze(eye.y, decks.map((deck) => ({ deck, at: deck.at(eye.x, eye.z) }))); // 降りた直後で、まだ描いていない
    const { deck, under } = this.facing!;
    const { x, z } = plane.at(spot);
    if (Math.hypot(x - eye.x, z - eye.z) > this.reach) return -1;
    const { top, base } = deck.at(x, z);
    bend(plane.radius, eye, x, z, under ? base : top, out).add(eye);
    return 0.5;
  }

  // 照準の先で、初めて雲に当たる所
  aim(eye: THREE.Vector3, way: THREE.Vector3): Readout | null {
    const { decks, plane, spot } = this;
    const high = plane.radius + eye.y;
    const along = high * way.y;
    // 機体より rise だけ高い球面までの距離。当たらなければ NaN
    const meet = (rise: number) => {
      const room = rise * (2 * high + rise);
      const s = Math.sqrt(along * along + room);
      return rise > 0 ? s - along : along < 0 ? -room / (s - along) : NaN;
    };
    let best: Readout | null = null;
    let least = 2 * this.reach;
    for (const deck of decks) {
      const here = deck.at(eye.x, eye.z);
      const above = eye.y > here.top;
      if (!above && eye.y > here.base && here.body > DENSE) return null; // 雲の中
      let [face, far, body] = [above ? deck.top : deck.base, NaN, 0];
      for (let i = 0; i < 5; i++) { // 凹凸に合わせて、少しずつ直す
        far = meet(face - eye.y);
        if (!(far < least)) break;
        unbend(plane.radius, eye, spot.copy(way).multiplyScalar(far), spot);
        const at = deck.at(spot.x, spot.z);
        [face, body] = [above ? at.top : at.base, at.body];
      }
      if (!(far < least) || body < DENSE) continue;
      least = far;
      const { name, bars: [top, base] } = deck.spec;
      best = { ...plane.degrees(spot.x, spot.z), at: way.clone().multiplyScalar(far).add(eye), height: null, layer: { name, bars: `${number(top)}〜${number(base)} hPa` } };
    }
    return best;
  }

  sample(): null {
    return null;
  }

  axes(spot: Spot, up: THREE.Vector3, north: THREE.Vector3): void {
    const { x, z } = this.plane.at(spot);
    const turn = this.plane.north(x, z);
    up.set(0, 1, 0);
    north.set(Math.sin(turn), 0, -Math.cos(turn));
  }
}
