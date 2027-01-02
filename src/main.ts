import * as THREE from 'three';
import './style.css';
import { CameraRig, Rail } from './rail';
import { Hud } from './ui/hud';
import type { Marker } from './ui/hud';
import { Controls } from './ui/controls';
import { Awake } from './ui/awake';
import { SoundPanel } from './ui/soundpanel';
import { InfoCard } from './ui/infocard';
import { Gauges } from './ui/gauges';
import { Chart } from './ui/chart';
import type { Opening } from './ui/chart';
import type { Ground } from './ui/rockchart';
import type { Stage } from './ui/task';
import type { Trail } from './ui/trail';
import type { Counter } from './ui/count';
import { MapTools, digitsOf, grainText, unitParts } from './ui/maptools';
import { PlaceLabels } from './ui/places';
import { Ruler, stamp } from './ui/ruler';
import { compose } from './ui/picture';
import type { Shot } from './ui/picture';
import { save } from './ui/save';
import { SkyGuide, STAR_CREDIT, sunDisc } from './ui/skyguide';
import type { Disc, Find, Sight } from './ui/skyguide';
import { atmospheres, dipText, length, number, pressure, spotText, strength, three, titleOf, turnText, within } from './ui/words';
import { decode, encode, LINKED } from './link';
import type { Link } from './link';
import { hull, marsAir, MARS_AU, MARS_EDGE, MARS_FLOOR } from './atmosphere';
import type { Outside } from './atmosphere';
import { CARDS } from './cards';
import { craftSpot, craftTitle } from './craftcards';
import { fieldTitle } from './fieldcards';
import { insideTitle } from './insidecards';
import { rockTitle } from './rockcards';
import { Pace } from './pace';
import { Sound } from './audio/sound';
import type { MoodName } from './audio/score';
import { WarpEffect } from './effects/warp';
import { createStarShell, DustField } from './world/stars';
import { createNebulas, createSunSprite } from './world/nebula';
import { createEarth, spinFacing } from './world/globe';
import { Heavens } from './world/heavens';
import { createMars, createMoon } from './world/planets';
import { Region } from './world/region';
import type { Charted, Keyed, Layer, Readout, Spot, Views } from './world/charted';
import type { Planet, SharedUniforms } from './world/planets';
import { buildSurfaceRailPoints, canyonCenter, createMarsSurface } from './world/terrain';
import { createEarthSurface } from './world/earthsurface';
import { createMoonSurface } from './world/moonsurface';
import { SHORT_RANGE } from './world/surface';
import type { Detail, LandKind, Pose, Surface } from './world/surface';
import { createCity } from './world/city/city';
import { CITY_PLACES } from './world/city/places';
import { createGiant } from './world/giant/giant';
import { GIANT_PLACES } from './world/giant/places';
import { createSite } from './world/site/site';
import { SITE_PLACES } from './world/site/places';
import { FreeFlight, orbitSpawn, TOOL_RANGE } from './freeflight';
import type { Body, FlightTelemetry } from './freeflight';
import { Clock, distanceText, solarDay } from './sky/almanac';
import { AU_KM, BODIES, KM_PER_UNIT, LIGHT_SPEED, homeOf } from './sky/bodies';
import type { BodyKind } from './sky/bodies';
import { aboutField, hasField, isMagnet, magnetOf, yearOf } from './sky/magnetism';
import { crafts, loadCrafts } from './sky/crafts';
import { daylight, seasonTitle } from './sky/daylight';
import { compass } from './sky/geodesy';
import { BASES, INSIDES, STUFF } from './sky/interiors';
import type { Mission } from './sky/missions';
import { moonAt } from './sky/orbits';
import { placeAt, placesOf } from './sky/names';
import type { Named, Place } from './sky/names';
import { rocks } from './sky/rocks';
import {
  EARTH_RADIUS, MARS_RADIUS, MOON_POS, MOON_RADIUS,
  RAIL_A, RAIL_B1, RAIL_B2, RAIL_C_KEYFRAMES,
  SUBTITLES, SURFACE_IN_T, TOUR_LENGTH, WORLD_SWAP_T, phaseAt, segmentAt,
} from './tour';
import type { RailKey } from './tour';

// 太陽は+Z寄り: レールが通る昼側を照らす(シーンの見せ場が明るくなる向き)
const LIGHT_DIR = new THREE.Vector3(0.25, 0.22, 0.94).normalize();
const FLASH_T = 63.55; // ワープ出口の閃光時刻
const COUNT_T = [53.6, 54.4, 55.2]; // 突入までの秒読みの音。字幕の「3… 2… 1…」に合わせる
// 上昇中に見下ろす「登ってきた峡谷」の注視点
const CANYON_LOOKBACK = new THREE.Vector3(1000, -40, canyonCenter(1000));

// 最初に日の当たっている経度。日本が昼で、よく見える向き
const FIRST_VIEW_LON = 136;
const SUN_AZIMUTH = Math.atan2(LIGHT_DIR.z, LIGHT_DIR.x);
const SUN = LIGHT_DIR.clone().setY(0).normalize(); // 自由飛行では、惑星の軌道面を水平にするので、太陽も水平の向きにある
const SAMPLE = '見本の地形';
const SEA_SPOT = { name: '海', lat: 27.25, lon: 140.87 }; // 海へ降りる所。手本にした西之島の位置

// 降下できる距離(表面からの距離の半径比)。縦長の画面では、土星の輪まで入るように遠くで止まるので、見渡す距離の ARRIVE_RANGE 倍までは降りられるようにする
const DESCEND_RANGE = 4.7;
const ARRIVE_RANGE = 1.3;
const PREPARE_RANGE = 2.6; // 街の地図を取り寄せ始める距離。降りる場所を選んだら、もっと遠くからでも始める
const PREPARE_SITE = 1.2;  // 惑星の地形では、近くから眺めるだけのことも多いので、もっと寄ってから
const HOVER_RANGE = 0.9;   // 惑星で降りる場所を選んだときに、見下ろす高さ(半径比)
const HOME_REACH = 700;    // 降りた所からこの距離までは、街そのものの解説を出す
const CARD_RANGE = 1.8;    // 宇宙で解説を出す距離。見渡すために止まる距離に対する倍率
const SPIN_TIME = 24;      // 自転を早送りするとき、1日(昼と夜)が過ぎる秒数。1年を早送りするときも、同じ秒数で過ぎる
const WARP_IN = 0.9;       // ワープの始まりと、着く時刻(秒)。着いた先の地図が届くまでは、最大で WARP_WAIT まで待つ
const WARP_OUT = 3.2;
const WARP_WAIT = 12;
const PICTURE = 2400;      // 保存する画像の、長い辺の画素数の目安
const FARTHEST = 3e5;      // 緯度と経度のない地表で、リンクから開ける範囲(m)
const SMALL_MAPS = Math.min(window.screen.width, window.screen.height) < 500; // スマホでは、惑星の地図を小さいほうで済ませる

// 外の空気の濃さ。音にだけ使う。同じ物の音が、火星では地球より約20dB(10分の1)小さく聞こえるが、
// そのままでは機内の音に埋もれるので、差を半分ほどに縮めてある
const AIR: Record<LandKind, number> = { earth: 1, moon: 0, mars: 0.35, mercury: 0, venus: 1, jupiter: 1, saturn: 1, uranus: 1, neptune: 1 };

// 景色に重ねるものの切り替えのキー
const VIEW_KEYS: Record<string, keyof Views | undefined> = { KeyK: 'names', KeyX: 'grid', KeyZ: 'plain', KeyO: 'figures', KeyE: 'circles', KeyU: 'inside', KeyJ: 'field', KeyY: 'craft' };
const SPACE_VIEWS: readonly (keyof Views)[] = ['inside', 'field', 'craft']; // 宇宙から見るときだけのもの

const LANDMARK_NEAR = 70; // 見どころにこれより近づいたら、名前を消す
const CARD_KEEP = 1.3;    // 解説を出したら、出した距離のこの倍率まで離れても、出したままにする
const SMALL_SCREEN = 500; // 短い辺がこれより短い画面(px)では、物の形を粗くしても見分けがつかない
const MARKER_REACH = 120; // 目印の幅の半分より少し長い(px)。画面の端からこれより外にある目印は出さない
const MARKER_ROW = 27;    // 重なった目印を、上へずらす幅(px)
const MARKER_TRIES = 8;
const SHELL = 4600;       // 星を置いてある、いちばん遠い所(world/stars.ts)
const AIM_REACH = 26;     // 照準からこの範囲(px)にある星や、探査機の印を読む
const HOLD_TIME = 0.3;    // 探査機の印に、照準をこれだけ合わせていたら(秒)、その解説を出す
const HOLD_REACH = 60;    // 照準がこれより離れたら(px)、その解説をやめる
const PLACE_REACH = THREE.MathUtils.degToRad(30); // 地球を見渡すとき、降りる場所が円盤の中心から離れてよい角度

type Mode = 'tour' | 'free';

// フリーフライトの降下/離脱。画面を覆いきったところで宇宙と地表を差し替える
interface Transition {
  surface: Surface;
  down: boolean;
  cover: number; // 画面を覆う濃さ 0..1
  swapped: boolean;
  waited: number; // 覆いきってから、地表の用意ができるのを待った時間(秒)
  link?: Link;    // リンクで開いた景色。降りたら、その位置に合わせる
}

// ほかの惑星へのワープ
interface Voyage {
  kind: BodyKind;
  region: Region; // 行き先
  au: number;     // 道のり(天文単位)
  way: THREE.Vector3;
  time: number;
  arrived: number | null; // 着いた時刻
}

// 降りられる場所
interface Landing {
  surface: Surface;
  name: string;
  spot?: Spot; // 実在の場所だけが持つ
}

const timeText = (date: number) => `${new Date(date).toLocaleString('ja-JP', { timeZone: 'UTC', dateStyle: 'long', timeStyle: 'short' })}(世界時)`;
const inKm = (metres: number) => (metres < 1000 ? `${Math.round(metres)} m` : metres < 1e6 ? `${(metres / 1000).toFixed(1)} km` : distanceText(metres / 1000));

// 画面に出す目印
interface Mark {
  name: string;
  pos: THREE.Vector3;
  dist: string;
  far: number; // 近い順に並べるための距離
  lift?: number; // 指す物を隠さないよう、上へずらす幅(px)
  no?: number;   // 見どころ(FR-86)の番号
  pick(): void;
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

function ramp(t: number, a: number, b: number): number {
  return clamp01((t - a) / (b - a));
}

// 大気圏突入/離脱のヘイズ(画面を覆う砂塵。ピークで世界を差し替える: FR-47)
function hazeEnvelope(t: number): number {
  const descent = Math.min(ramp(t, 84.5, 87.8), 1 - ramp(t, 88.6, 91));
  const ascent = Math.min(ramp(t, 123, 125.7), 1 - ramp(t, 126.4, 128.5));
  return Math.max(descent, ascent);
}

// 突入時の摩擦光(画面端のオレンジのグロー)
function entryGlowEnvelope(t: number): number {
  return Math.min(ramp(t, 82, 86.5), 1 - ramp(t, 88, 89.5));
}

// ツアーの宇宙にある天体。船体に落ちる影を調べるのに使う
const tourBody = (name: string, kind: BodyKind, pos: THREE.Vector3, radius: number): Body => ({ name, kind, pos, radius, view: 0 });
const TOUR_HOME = [tourBody('地球', 'earth', new THREE.Vector3(), EARTH_RADIUS), tourBody('月', 'moon', new THREE.Vector3(...MOON_POS), MOON_RADIUS)];
const TOUR_MARS = [tourBody('火星', 'mars', new THREE.Vector3(), MARS_RADIUS)];

// 宇宙での船体の温度。天体が太陽をさえぎる所では、日かげになる
const away = new THREE.Vector3();
function hullAt(pos: THREE.Vector3, bodies: readonly Body[], au: number, sun = LIGHT_DIR): Outside {
  const shadow = bodies.find((body) => {
    const along = away.copy(pos).sub(body.pos).dot(sun);
    return along < 0 && away.addScaledVector(sun, -along).length() < body.radius;
  });
  return hull(au, shadow?.name ?? null);
}

class App {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly rig: CameraRig;
  private readonly hud: Hud;
  private readonly controls: Controls;
  private readonly awake = new Awake();
  private readonly sound = new Sound();
  private readonly soundPanel = new SoundPanel(this.sound);
  private readonly card = new InfoCard((kind, graph) => (graph ? this.chart.showOn(graph, kind, this.here, graph === 'craft' ? this.held : null) : this.visit(kind, 'inside')), (id) => this.landAt(id),
    (kind) => this.chart.showLab(kind, this.here), (kind) => void this.openTrail(kind), (kind) => this.chart.showSky(`${kind},path`, this.here));
  private readonly gauges = new Gauges(() => this.card.toggleAir());
  private readonly shared: SharedUniforms = {
    uTime: { value: 0 },
    uLightDir: { value: LIGHT_DIR },
  };

  private readonly rails: Record<RailKey, Rail>;
  private readonly worldA = new THREE.Group();
  private readonly worldB = new THREE.Group();
  private readonly freeWorld = new THREE.Group();
  private readonly mars = createMarsSurface(this.shared); // ツアー/フリー共用のソアリン型地表: FR-47/48
  private readonly moon = createMoonSurface(this.shared); // フリー専用: FR-25
  private readonly sea = createEarthSurface(this.shared); // フリー専用: FR-27
  private readonly surfaces: Surface[] = [this.sea, this.moon, this.mars];
  private readonly globe = createEarth(EARTH_RADIUS, { uTime: this.shared.uTime, uLightDir: { value: SUN } }); // 自由飛行の地球
  private readonly heavens = new Heavens(); // 自由飛行の星空
  private readonly guide = new SkyGuide(this.heavens);
  private readonly skybox = new THREE.Group();
  private readonly decor = new THREE.Group(); // ツアーの、飾りの星空
  private readonly nebulas = createNebulas();
  private readonly sunlight = createSunSprite(LIGHT_DIR);
  private readonly planets: Planet[] = [];
  private readonly dust = new DustField();
  private readonly warp = new WarpEffect();

  // モード
  private mode: Mode = 'tour';

  // ツアー状態
  private tourTime = 0;
  private prevTourTime = 0;
  private started = false;
  private paused = false;
  private ended = false;

  // フリーフライト状態
  private readonly free = new FreeFlight();
  private readonly landings: Landing[];
  private readonly picks = new Map<LandKind, Landing>(); // それぞれの天体で、降りる場所
  private chosen: Landing | null = null; // 自分で選んだ、降りる場所。選ぶまでは、地図の取り寄せを控える
  private errand: Place | null = null;   // 地表から離れて、宇宙から見に行く地形
  private bound: BodyKind | null = null; // 地表から離れて、向かう天体
  private quest: { at: BodyKind; run(): void } | null = null; // その天体に着いたらすること。探査機が降りた所や、選んだ土地の上へ飛ぶ
  private dark = false;                  // そばにいる衛星が、惑星の影に入っているか
  private outside: Outside | null = null; // 機体の外の様子
  private marks: (Mark | null)[] = [];
  private readonly touchdown = new THREE.Vector3(); // 降りた直後にいた所
  private home = HOME_REACH; // そこからこの距離までは、降りた場所そのものの解説を出す
  private transition: Transition | null = null;
  private deep = false; // 深い海のBGMにしているか
  private bottomed = false; // 巨大惑星の、降りられるいちばん深い所にいるか
  private place: string | null = null; // 解説を出している見どころ

  // 惑星めぐり(FR-70)
  private readonly clock = new Clock();
  private readonly chart: Chart;
  private readonly tools: MapTools;
  private readonly labels = new PlaceLabels();
  private region: Region | null = null; // いまいる惑星のまわり。自由飛行のあいだだけある
  private voyage: Voyage | null = null;
  private seen: Charted | null = null;   // 地図の道具で見ている、惑星か地表
  private places: readonly Place[] = []; // その地名
  private sited: readonly Mission[] = []; // その天体の、降りた所や落ちた所の分かっている探査機
  private marking = false;               // 探査機の印を出しているか
  private lapse: { from: number; part: number } | null = null; // 1年を早送りしている間の、始めた日時と、進んだ割合
  private held: Mission | null = null;   // 照準を合わせて、解説を出している探査機
  private eyed: { one: Mission | null; time: number } = { one: null, time: 0 }; // いま照準の先にある印と、合わせている時間(秒)

  // 測る・記録する・持ち出す(FR-75)
  private readonly ruler = new Ruler(() => this.linkHere());
  private pointer: { x: number; y: number } | null = null; // 景色の上にあるマウスの位置
  private near: BodyKind = 'earth'; // いちばん近い天体
  private trail: Trail | null = null; // 見どころをめぐる道具(FR-86)。初めて開くときに読み込む
  private counter: Counter | null = null; // クレーターを数える画面(FR-87)。これも、初めて開くときに読み込む
  private readonly toast = document.getElementById('toast')!;
  private toasting = 0;

  private comfort = false;
  private quality: 'high' | 'low' = 'high';
  private pace: Pace | null = new Pace(); // 解像度の自動調整
  private pixelRatio = 0;
  private readonly view = new THREE.Vector2(); // 画面の大きさ(CSSピクセル)

  private speedSm = 0;
  private prevRailPos: THREE.Vector3 | null = null;

  private readonly sidePanels = [...document.querySelectorAll<HTMLElement>('#toolbar, #card, #map, #map-tools, #readout, #ruler, #landings, .fi-actions, .fi-keys, #stick, #thrusters')]; // 景色に重なる欄
  private readonly dashboard = document.getElementById('console')!;
  private readonly compact = window.matchMedia('(max-width: 640px), (max-height: 480px)'); // スマホの大きさの配置(style.css と同じ条件)

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpAhead = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpBias = new THREE.Vector3();
  private readonly projV = new THREE.Vector3();
  private readonly camFwd = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x020208);
    this.renderer.toneMapping = THREE.NoToneMapping;

    this.rails = {
      A: new Rail(RAIL_A),
      B1: new Rail(RAIL_B1),
      C: new Rail({ points: buildSurfaceRailPoints(), keyframes: RAIL_C_KEYFRAMES }),
      B2: new Rail(RAIL_B2),
    };

    this.rig = new CameraRig();
    this.scene.add(this.rig.camera);
    this.rig.camera.add(this.warp.group);

    // 遠景(カメラ追従: 星・星雲・太陽)。見た目は変えずに、最も遠い天体や地形より奥へ押し出す
    this.decor.add(createStarShell(), this.nebulas);
    this.skybox.add(this.decor, this.sunlight);
    this.skybox.scale.setScalar(2);
    this.scene.add(this.skybox, this.heavens.group);
    this.scene.add(this.dust.points);

    // 世界A: 地球+月(ツアー序盤)
    const earth = createEarth(EARTH_RADIUS, this.shared);
    const moon = createMoon(MOON_RADIUS, this.shared);
    moon.group.position.set(MOON_POS[0], MOON_POS[1], MOON_POS[2]);
    earth.spin.angle = spinFacing(FIRST_VIEW_LON, SUN_AZIMUTH);
    this.worldA.add(earth.group, moon.group);
    // 世界B: 火星(ツアー軌道)
    const mars = createMars(MARS_RADIUS, this.shared);
    this.worldB.add(mars.group);
    this.planets.push(earth, moon, mars);

    // 自由飛行の宇宙。訪れている惑星は、Region が入れ替える
    this.freeWorld.add(this.globe.group);
    this.planets.push(this.globe);

    // 地球で降りられる所。最初は東京
    const cities = CITY_PLACES.map((place) => createCity(this.renderer, place, this.shared, () => this.detail));
    // 惑星と月で降りられる、実際の地形(FR-74)。調査をもとに作った見本の地形は、最後に並べる
    const sites = SITE_PLACES.map((place) => ({
      surface: createSite(this.renderer, place, () => this.region?.globe(place.body), this.shared, () => this.detail),
      name: place.short, spot: place.centre,
    }));
    // 木星から海王星までは、大気に降りる(FR-76)
    const skies = GIANT_PLACES.map((place) => ({
      surface: createGiant(this.renderer, place, () => this.region?.globe(place.body), () => this.clock.date, () => this.detail),
      name: place.short, spot: place.centre,
    }));
    this.surfaces.push(...cities, ...[...sites, ...skies].map(({ surface }) => surface));
    this.landings = [
      ...cities.map((surface) => ({ surface, name: surface.label, spot: surface.place })),
      { surface: this.sea, name: SEA_SPOT.name, spot: SEA_SPOT },
      ...sites,
      ...skies,
      { surface: this.moon, name: SAMPLE },
      { surface: this.mars, name: SAMPLE },
    ];
    for (const landing of [...this.landings].reverse()) this.picks.set(landing.surface.kind, landing); // はじめは、それぞれの最初の場所
    this.globe.spin.angle = spinFacing(this.landing('earth').spot!.lon, 0);

    this.scene.add(this.worldA, this.worldB, this.freeWorld, ...this.surfaces.map((s) => s.group));

    this.hud = new Hud({
      onStart: () => this.beginTour(),
      onFree: () => this.beginFree(),
      onReplay: () => this.replayTour(),
      onReturnMenu: () => this.returnToMenu(),
      onComfortChange: (v) => { this.comfort = v; },
      onMarker: (i) => this.marks[i]?.pick(),
      onLanding: (i) => (i ? this.choose(this.landingsHere()[i - 1]) : void this.openTrail()),
      onPrompt: () => this.changeWorld(),
      onGiveUp: () => this.giveUp(),
      onPause: () => this.togglePause(),
      onQuality: () => this.toggleQuality(),
      onChart: () => this.chart.show(true, this.here),
      onLabs: () => this.chart.showLab(null, this.here),
      onPlanet: (kind) => this.visit(kind),
    });
    this.controls = new Controls(canvas, {
      onLook: (dx, dy) => (this.mode === 'free' ? this.free : this.rig).addLook(dx, dy),
      onTap: (x, y) => this.tap(x, y),
      onDoubleTap: () => { if (this.mode === 'tour') this.rig.recenter(); },
      onStick: (x, y) => this.free.setStick(x, y),
      onHold: (code, down) => this.free.setKey(code, down),
    });
    this.chart = new Chart(this.clock, {
      onVisit: (kind, open, one) => this.visit(kind, open, one && (() => this.goToCraft(one))),
      onRocks: (kind, ground) => this.visitRocks(kind, ground),
      onSun: (kind, spot) => this.visitSun(kind, spot),
      onTrail: (kind) => void this.openTrail(kind),
      onShow: () => this.letGo(),
      stage: {
        probe: () => this.probe(),
        open: (link) => this.openLink(decode(link)),
        shift: (date) => this.shift(date),
        rule: (from) => { this.ruler.start(); this.ruler.pin(from); },
      },
    });
    this.tools = new MapTools({
      onLayer: (layer) => this.seen?.setLayer(layer),
      onFind: (place) => this.goTo(place),
      onCraft: (one) => this.goToCraft(one),
      onGaze: (star) => this.gaze(star),
      onMiss: (words) => this.tell(`「${words.slice(0, 24)}」は、ここでは見つかりません`),
      onJump: ({ at, name, more }) => { this.clock.set(at!); this.tell(`日付を、${name}の${more}に移しました`); },
      onRuler: () => (this.ruler.active ? this.ruler.close() : this.measure()),
      onLink: () => this.copyLink(),
      onPicture: () => this.takePicture(),
      onCount: () => {
        const at = this.aimed();
        if (at && !at.inside) location.hash = `count=${[this.near, at.lat.toFixed(2), at.lon.toFixed(2)]}`;
        else this.tell('照準を、数えたい所に合わせてください');
      },
    });
    this.bindKeys();
    canvas.addEventListener('pointermove', ({ pointerType, clientX: x, clientY: y }) => { this.pointer = pointerType === 'mouse' ? { x, y } : null; });
    canvas.addEventListener('pointerleave', () => { this.pointer = null; });

    this.setQuality('high');

    // デバッグ/検証用フック(スクリーンショット取得などに使用)
    (window as unknown as Record<string, unknown>).__cosmo = {
      start: () => this.beginTour(),
      free: () => this.beginFree(),
      seek: (t: number) => this.seek(t),
      approach: (kind: BodyKind) => this.visit(kind),
      region: () => this.region?.kind ?? null,
      voyaging: () => this.voyage !== null,
      date: (at?: string) => { if (at) this.clock.set(Date.parse(at)); return new Date(this.clock.date).toISOString(); },
      chart: (open: boolean) => this.chart.show(open, this.here),
      layer: (layer: Layer) => this.seen?.setLayer(layer),
      view: (name: keyof MapTools['views'], on: boolean) => { if (this.tools.views[name] !== on) this.tools.flip(name); },
      over: (name: string) => { const place = this.places.find((p) => p.name === name); if (place) this.goTo(place); return !!place; },
      aim: () => this.aimed(),
      sites: () => this.seen?.sites?.map(({ one }) => one.name) ?? [],
      layers: () => this.seen?.layers,
      finer: () => this.region?.globe(this.near)?.busy ?? false, // 細かい地図を、取り寄せている途中か
      bodies: () => this.region?.bodies.map(({ kind, pos, radius, view }) => ({ kind, pos: pos.toArray(), radius, view })),
      visit: (i: number) => this.free.visit(this.free.surface!.landmarks[i]),
      descend: () => this.tryDescend(),
      ascend: () => this.tryAscend(),
      key: (code: string, down: boolean) => this.free.setKey(code, down),
      look: (dx: number, dy: number) => this.free.addLook(dx, dy),
      pos: () => this.free.pos.toArray().map((n) => Math.round(n)),
      surface: () => this.free.surface?.id ?? null,
      busy: () => this.free.surface?.busy ?? false, // 地形や地面の絵を、まだ作っている途中か
      info: () => { const { render, memory } = this.renderer.info; return { calls: render.calls, triangles: render.triangles, geometries: memory.geometries, textures: memory.textures }; },
      ready: (id: string) => this.surfaces.find((s) => s.id === id)!.ready,
      choose: (id: string) => this.choose(this.landings.find((l) => l.surface.id === id)!),
      land: (id: string) => { // 上空へ飛ばずに、すぐ降りる
        const landing = this.landings.find((l) => l.surface.id === id)!;
        this.pick(landing);
        this.tryDescend();
      },
      place: (pos: THREE.Vector3Tuple, look: THREE.Vector3Tuple) =>
        this.free.reset({ pos: new THREE.Vector3(...pos), look: new THREE.Vector3(...look) }, this.free.surface),
      ground: (x: number, z: number) => this.free.surface?.heightAt(x, z),
      exact: () => this.free.pos.toArray(),
      floor: () => this.free.surface?.heightAt(this.free.pos.x, this.free.pos.z, this.free.pos.y),
      walled: () => { const p = this.free.pos.clone(); this.free.surface?.keepOffWalls(p); return p.distanceTo(this.free.pos) > 2; }, // 壁にめり込んでいるか
      sights: () => this.free.surface?.landmarks.map((l) => l.name),
      cards: () => Object.keys(CARDS),
      card: (place: string) => this.card.show(place),
      off: (i: number) => this.free.pos.distanceTo(this.free.surface!.landmarks[i].from),
      stand: (i: number) => { const { from, pos } = this.free.surface!.landmarks[i]; this.free.reset({ pos: from, look: pos }, this.free.surface); }, // 見どころを見渡す所へ、すぐ移る
      camera: () => this.rig.camera.position.toArray(),
      facing: () => this.rig.camera.getWorldDirection(new THREE.Vector3()).toArray(),
      fov: () => this.rig.camera.fov,
      time: () => this.tourTime,
      mode: () => this.mode,
      fps: () => this.hud.currentFps,
      resolution: () => this.pixelRatio,
      fixResolution: () => { this.pace = null; }, // 画像を比べるときに、解像度が変わらないようにする
      link: () => this.linkHere(),
      picture: () => this.picture().toDataURL('image/png'),
      ruler: this.ruler,
      heavens: this.heavens,
    };

    const follow = () => {
      const [, tool, name] = /^#(lab|sight|count|seen)=([a-z0-9.,-]*)$/.exec(location.hash) ?? []; // 実習(FR-84)か、見どころ(FR-86)か、数える画面(FR-87)か、地球から見た姿(FR-88)を開くリンク
      if (tool === 'count') return void this.openCount(name);
      this.counter?.close();
      if (tool === 'lab') this.chart.showLab(name, this.here);
      else if (tool === 'seen') this.chart.showSky(name, this.here);
      else if (tool) void this.openTrail(name);
      else this.openLink(decode(location.hash));
    };
    window.addEventListener('hashchange', follow);
    follow();
  }

  run(): void {
    let last = performance.now();
    this.renderer.setAnimationLoop((now) => {
      const elapsed = Math.max(0, now - last) / 1000;
      last = now;
      if (this.counter?.open) return; // クレーターを数えている間は、飛行も描画も止めておく
      this.hud.tickFps(elapsed); // 上限をかける前の実時間で数える(20fps未満も正しく表示するため)
      if (this.paced) this.pace?.tick(elapsed);
      this.fitCanvas();
      this.update(Math.min(elapsed, 0.05));
    });
  }

  // ---- ツアーモード -------------------------------------------------------
  private beginTour(): void {
    this.mode = 'tour';
    this.started = true;
    this.hud.setFreeMode(false);
    this.hud.showStart(false);
    this.seek(0);
  }

  private replayTour(): void {
    this.ended = false;
    this.paused = false;
    this.hud.showEnd(false);
    this.hud.setPaused(false);
    this.seek(0);
  }

  private seek(t: number): void {
    this.tourTime = Math.max(0, Math.min(t, TOUR_LENGTH));
    this.prevTourTime = this.tourTime;
    this.prevRailPos = null;
    this.rig.snapLook();
    if (this.tourTime < TOUR_LENGTH && this.ended) {
      this.ended = false;
      this.hud.showEnd(false);
    }
    this.hud.setFade(0);
  }

  // ---- フリーフライトモード ----------------------------------------------
  private beginFree(kind: BodyKind = 'earth'): void {
    this.mode = 'free';
    this.started = true;
    this.transition = null;
    this.hud.showStart(false);
    this.hud.showEnd(false);
    this.hud.setFreeMode(true);
    this.card.toggleAir(false);
    this.hud.setFade(0);
    this.hud.setHaze(0);
    this.hud.setEntryGlow(0);
    this.warp.setIntensity(0);
    this.letGo();
    this.voyage = null;
    this.heavens.request();
    this.enter(new Region(homeOf(kind), SUN, this.globe, SMALL_MAPS));
    this.near = kind;
    if (kind === 'earth') this.free.reset({ pos: this.facing(new THREE.Vector3(70, 60, 235)), look: new THREE.Vector3() }, null); // 地球を見渡す位置から
    else this.arrive(kind);
  }

  // ---- 惑星めぐり --------------------------------------------------------
  // 惑星のまわりの宇宙を入れ替える
  private enter(region: Region): void {
    if (region !== this.region) this.region?.close();
    this.region = region;
    this.freeWorld.add(region.group);
    this.globe.group.visible = region.kind === 'earth';
    this.tidy(null);
    this.free.bodies = region.bodies;
    region.move(this.clock.date);
    region.update(0, this.free.pos, this.halfView, this.rig.camera.aspect, Math.max(1, this.view.y), this.tools.views);
    this.watch(null);
  }

  // 天体を見渡す所に、近づきながら現れる
  private arrive(kind: BodyKind): void {
    const { pos, view } = this.body(kind)!;
    const out = this.region!.approach(kind);
    this.near = kind;
    this.dark = false;
    if (kind === 'earth') this.facing(out);
    this.free.reset({ pos: out.multiplyScalar(1.5 * view).add(pos), look: pos }, null, 0.39 * view);
  }

  // 地球の中心から見た機体の向き out を、降りる場所が円盤のふちに寄らない所まで回す
  private facing(out: THREE.Vector3): THREE.Vector3 {
    const place = this.noonAt(this.landing('earth'));
    const over = out.angleTo(place) - PLACE_REACH;
    return over > 0 ? out.applyAxisAngle(new THREE.Vector3().crossVectors(out, place).normalize(), over) : out;
  }

  private body(kind: BodyKind): Body | undefined {
    return this.region?.body(kind);
  }

  private get halfView(): number {
    return THREE.MathUtils.degToRad(31); // ふだんの視野の半分
  }

  // 天体へ向かう。同じ宇宙にあれば飛んで行き、ほかの惑星へはワープする。
  // open が inside なら、切り開いて内部を、field なら、磁力線を、craft なら、探査機の印を、rock なら、地質図を、season なら、日当たりを見せる。もう見渡せる所にいれば、動かない。
  // run は、着いたらすること
  private visit(kind: BodyKind, open: Opening = null, run?: () => void): void {
    this.quest = run ? { at: kind, run } : null;
    if ((open === 'inside' || open === 'field' || open === 'craft') && !this.tools.views[open]) this.tools.flip(open);
    if (this.mode !== 'free') {
      this.hud.showStart(false);
      this.beginFree(kind);
      return;
    }
    if (this.voyage || this.transition || !this.region || (open && this.seen === this.region.globe(kind))) return;
    const near = this.body(kind);
    if (near) {
      if (this.free.surface) {
        this.bound = this.free.surface.kind === kind ? null : kind;
        this.tryAscend();
      } else this.headTo(near);
      return;
    }
    const planet = homeOf(kind);
    const { way, au } = this.region.others.find((other) => other.kind === planet)!;
    const region = new Region(planet, SUN, this.globe, SMALL_MAPS);
    region.request(kind);
    this.voyage = { kind, region, au, way: way.clone(), time: 0, arrived: null };
    this.letGo();
    if (this.free.surface) this.free.climb();
    else this.free.headFor(BODIES[kind].name, way);
    this.sound.play('count');
  }

  // 天体へ行って、地質図を見せる。選んだ所があれば、着いてから、その上へ飛ぶ
  private visitRocks(kind: BodyKind, { by, item, spot, name }: Ground): void {
    this.seal();
    this.visit(kind, 'rock', spot ? () => this.flyOver(kind, name, spot, 0.5 * this.body(kind)!.radius) : undefined);
    const globe = (this.voyage?.region ?? this.region)?.globe(kind);
    globe?.setLayer(by);
    for (const one of [null, ...(item === null ? [] : [item])]) globe?.choose(one); // 前に選んだ物は、忘れさせる
  }

  // 天体へ行って、日当たりの地図を見せる
  private visitSun(kind: BodyKind, spot: Spot | null): void {
    this.seal();
    this.visit(kind, 'season', spot ? () => this.flyOver(kind, seasonTitle(kind), spot, 1.9 * this.body(kind)!.radius) : undefined);
    (this.voyage?.region ?? this.region)?.globe(kind)?.setLayer('sun');
  }

  // 同じ惑星のまわりにある天体へ、自動操縦で向かう。遠い惑星では、着いたときに昼の側が見える所へ回る
  private headTo(body: Body): void {
    const region = this.region!;
    if (this.tools.views.year && body.kind !== this.near) this.tools.flip('year'); // 1年を早送りしている間は、ほかの天体が速く回っていて、追いつけない
    if (region.kind === 'earth') return this.free.requestApproach(body);
    this.free.hover(body.name, { pos: region.approach(body.kind).multiplyScalar(body.view).add(body.pos), look: body.pos.clone() }, body.kind);
  }

  // いまいる天体。ロビーでは null
  private get here(): BodyKind | null {
    return this.region ? this.free.surface?.kind ?? this.near : null;
  }

  // ワープを進める。戻り値は、始まる前のため具合と、ワープの濃さ
  private stepVoyage(dt: number): { charge: number; warp: number } {
    const trip = this.voyage;
    if (!trip) return { charge: 0, warp: 0 };
    const before = trip.time;
    trip.time += dt;
    if (before < WARP_IN && trip.time >= WARP_IN) this.sound.play('jump');
    if (trip.arrived === null && trip.time > WARP_OUT && (trip.region.readyFor(trip.kind) || trip.time > WARP_WAIT)) {
      trip.arrived = trip.time;
      this.transition = null;
      this.hud.setHaze(0);
      this.enter(trip.region);
      this.arrive(trip.kind);
      this.hud.flash();
      this.sound.play('arrive');
    }
    const left = trip.arrived === null ? 1 : 1 - (trip.time - trip.arrived) / 0.7;
    if (left <= 0) this.voyage = null;
    return { charge: trip.arrived === null ? ramp(trip.time, 0, WARP_IN) : 0, warp: Math.min(ramp(trip.time, WARP_IN, WARP_IN + 0.7), clamp01(left)) };
  }

  // 地図を見ている天体や地表を替える。地名は、着いてから取り寄せる
  private watch(chart: Charted | null): void {
    if (chart === this.seen) return;
    this.seen = chart;
    this.places = [];
    this.sited = [];
    this.labels.use(null, []);
    if (!chart) return;
    chart.request(true);
    if (chart.views.includes('craft')) this.listSites(chart);
    placesOf(chart.kind).then((places) => {
      if (this.seen !== chart) return;
      this.places = places;
      this.labels.use(chart, places);
    }, (error) => console.warn('地名を読み込めませんでした', error));
  }

  // その天体に降りた探査機や、落ちた探査機を並べる
  private listSites(chart: Charted): void {
    loadCrafts().then(({ missionsOf, targetOf }) => {
      if (this.seen === chart) this.sited = missionsOf(targetOf(chart.kind)).filter(({ spot }) => spot);
    }, (error) => {
      console.warn('探査機の記録を読み込めませんでした', error);
      if (this.seen === chart && this.tools.views.craft) this.tell('探査機の記録を読み込めませんでした。通信を確かめて、印を出し直してください');
    });
  }

  // 名前で選んだ地形へ向かう。地表にいて、遠すぎるときは、宇宙へ出てから向かう
  private goTo(place: Place): void {
    const { surface } = this.free;
    if (!this.seen || this.transition || this.voyage) return;
    this.seal();
    if (!surface) {
      this.flyOver(this.seen.kind, place.title, place, (1.6 * place.reach) / KM_PER_UNIT);
      return;
    }
    const sight = surface.overlook?.(place, place.reach, this.free.pos);
    if (sight) this.free.visit({ ...sight, name: place.title });
    else {
      this.errand = place;
      this.tryAscend();
    }
  }

  // 探査機が降りた所や、落ちた所の上へ飛ぶ。印を出していなければ、出す
  private goToCraft(one: Mission): void {
    const { dateText, markDate, spotOf, startOf } = crafts()!;
    const spot = spotOf(one);
    if (!spot || !this.seen || this.free.surface || this.transition || this.voyage) return;
    this.seal();
    if (!this.tools.views.craft) this.tools.flip('craft');
    const date = markDate(one);
    if (startOf(date) > this.clock.date) this.tell(`${one.name}の印は、日付を${dateText(date)}より後にすると出ます`);
    this.flyOver(this.seen.kind, one.name, spot, 0);
  }

  // 探査機が降りた所の地形へ降りる。遠すぎれば、その上空へ向かう
  private landAt(id: string): void {
    const landing = this.landings.find(({ surface }) => surface.id === id);
    if (!landing) return;
    if (this.surfaceInRange()?.kind !== landing.surface.kind) return this.choose(landing);
    this.pick(landing);
    this.tryDescend();
  }

  // 景色をたたいた。測っているときは点を決め、探査機の印なら、その上へ飛ぶ
  private tap(x: number, y: number): void {
    if (this.ruler.choosing) return this.ruler.pin(this.groundAt(x, y));
    if (this.mode !== 'free') return;
    const one = this.groundAt(x, y)?.craft;
    if (one) this.goToCraft(one);
  }

  // 天体の、その地点の真上へ飛ぶ。大きな地形ほど、離れて見下ろす。夜の側なら、照らして見せる。least と most は、離れてよい範囲(半径の倍数)
  private flyOver(kind: BodyKind, name: string, spot: Spot, far: number, least = 0.17, most = 1.9, aim?: (pose: Pose) => void): void {
    const body = this.body(kind)!;
    const pose = this.over(kind, spot, Math.min(most * body.radius, Math.max(least * body.radius, far)));
    if (pose.look.clone().sub(body.pos).normalize().dot(this.region!.sun) < 0.12 && !this.tools.views.plain) this.tools.flip('plain');
    aim?.(pose);
    this.free.hover(name, pose, kind);
  }

  // 地点の真上の、地面から far の所。真下を向くと機首の向きが定まらないので、少し南から見下ろす
  private over(kind: BodyKind, spot: Spot, far: number): Pose {
    const { pos, radius } = this.body(kind)!;
    const { figure, group: { quaternion: turn } } = this.region!.globe(kind)!;
    const up = figure.place(spot, new THREE.Vector3()).applyQuaternion(turn);
    const at = up.clone().multiplyScalar(radius).add(pos); // 遠くの天体は近くに縮めて描くので、描いた位置からは求められない
    up.normalize();
    const side = new THREE.Vector3(0, -1, 0).applyQuaternion(turn);
    side.addScaledVector(up, -side.dot(up)).normalize();
    return { pos: at.clone().addScaledVector(up, far).addScaledVector(side, 0.25 * far), look: at };
  }

  // 照準の先の地点
  private aimed(): Readout | null {
    const { camera } = this.rig;
    return this.seen?.aim(camera.position, camera.getWorldDirection(this.camFwd), this.aimReach) ?? null;
  }

  // 画面の (x, y) に見える地点。切り口の中は、地面ではないので null
  private groundAt(x: number, y: number): Readout | null {
    const { camera } = this.rig;
    const way = new THREE.Vector3((2 * x) / this.view.x - 1, 1 - (2 * y) / this.view.y, 0.5).unproject(camera).sub(camera.position).normalize();
    const at = this.seen?.aim(camera.position, way, this.aimReach);
    return at && !at.inside ? at : null;
  }

  // 印を読む範囲(ラジアン)
  private get aimReach(): number {
    return THREE.MathUtils.degToRad(AIM_REACH / this.perDegree);
  }

  // 見どころをめぐる道具を出す(FR-86)。to は、天体か、見どころの名前。fly でなければ、飛ばずに、その案内だけを出す
  private async openTrail(to: string | null = null, fly = true): Promise<void> {
    try {
      const { Trail } = await import('./ui/trail');
      this.chart.show(false);
      if (this.hud.readingSources) this.hud.showSources(false);
      this.trail ??= new Trail({
        ruler: this.ruler,
        views: this.tools.views,
        flip: (view) => this.tools.flip(view),
        seen: () => (this.free.surface || this.transition || this.voyage || this.clock.still ? null : this.seen),
        near: () => this.here ?? 'earth',
        bound: () => this.free.approaching,
        noon: (kind) => this.region!.noonOn(kind),
        fly: (name, spot, wide, aim) => {
          this.seal();
          this.flyOver(this.near, name, spot, wide / KM_PER_UNIT / (2 * Math.tan(this.halfView) * Math.min(1, this.rig.camera.aspect)), 0.125, 7, aim);
        },
        visit: (kind, run) => this.visit(kind, null, run),
        land: (id) => this.landAt(id),
      });
      this.trail.start(to, fly);
    } catch (error) {
      console.warn('見どころを読み込めませんでした', error);
      this.tell('見どころを読み込めませんでした。通信を確かめて、もう一度押してください');
    }
  }

  // クレーターを数える画面を開く(FR-87)。to は、区画か、場所。空なら一覧
  private async openCount(to: string): Promise<void> {
    try {
      this.counter ??= new (await import('./ui/count')).Counter();
      this.letGo();
      this.sound.hold(true); // 閉じると、update() が戻す
      this.counter.show(to);
    } catch (error) {
      console.warn('数える画面を読み込めませんでした', error);
      this.tell('数える画面を読み込めませんでした。通信を確かめて、もう一度押してください');
    }
  }

  // 内部を見せる切り口を閉じる。表面の地形へ向かうとき、行き先を取り除いてしまわないように
  private seal(): void {
    if (this.tools.views.inside) this.tools.flip('inside');
  }

  // 照準の先での、1kmの長さ(px)と、画面での北の向き(真上から右へ回る角度、ラジアン)
  private scaleAt(at: Readout): { perKm: number; north: number } {
    const { camera } = this.rig;
    const [up, way] = [new THREE.Vector3(), new THREE.Vector3()];
    if (at.inside) way.set(0, 1, 0).applyQuaternion(this.region!.globe(this.near)!.group.quaternion); // 切り口の上では、自転の軸の向き
    else this.seen!.axes(at, up, way);
    way.transformDirection(camera.matrixWorldInverse);
    return {
      perKm: this.view.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * at.at.distanceTo(camera.position) * this.seen!.unit),
      north: Math.atan2(way.x, way.y),
    };
  }

  // 惑星のまわりを、日時に合わせて動かす
  private stepRegion(dt: number, body: Body): void {
    const region = this.region!;
    this.near = body.kind;
    const { views } = this.tools;
    // 自転の早送りでは、太陽を止めて見るので、1日(昼と夜)がちょうど SPIN_TIME 秒で過ぎる
    if (!this.chart.open) this.clock.rate = views.spin && body.kind !== 'earth' ? solarDay(body.kind) * 3600 / SPIN_TIME : this.trail?.stop ? 0 : 1; // 見どころでは、天体の自転でずれていかないよう、時間を止める
    if (views.year) this.hurry(dt);
    else this.lapse = null;
    const { camera } = this.rig;
    region.move(this.clock.date, (kind, by) => {
      const along = kind === body.kind;
      this.free.carry(kind, by, along);
      if (!along) return;
      camera.position.add(by); // 早送りでは、1コマの間に軌道を大きく進む。カメラも、機体と一緒に運ぶ
      camera.updateMatrixWorld();
    });
    region.update(dt, this.free.pos, this.halfView, camera.aspect, Math.max(1, this.view.y), views);
    const { surface } = this.free;
    const close = !this.voyage && this.free.pos.distanceTo(body.pos) < TOOL_RANGE * body.view;
    // 近づいている間と、天体の向きが大きく変わる間は、切り口をこちらへ向け続ける
    const turning = this.chart.open || views.spin || views.year || (!this.free.gazing && this.free.approaching === body.name);
    region.slice(views.inside && close && !surface ? body.kind : null, turning);
    const dark = close && !surface && region.eclipsed(body.kind);
    if (dark && !this.dark) this.tell(`${body.name}は、${BODIES[region.kind].name}の影に入っています(食)`);
    this.dark = dark;
    this.watch(surface ? surface.chart ?? null : close ? region.globe(body.kind)! : null);
    if (surface?.chart) surface.chart.grid = views.grid;
    // 探査機の記録を読み込めなかったときは、印を出し直したときや、太陽系の地図で読み込めたあとに、並べ直す
    if (this.seen?.views.includes('craft') && !this.sited.length && (crafts() || (views.craft && !this.marking))) this.listSites(this.seen);
    this.marking = views.craft;
    this.tools.use(this.seen, this.places, this.sited, this.heavens.group.visible ? this.guide.all : null, this.voyage !== null);
  }

  // 1年を早送りする。1年が過ぎたときと、暦の終わりに着いたときは、止める
  private hurry(dt: number): void {
    const lapse = (this.lapse ??= { from: this.clock.date, part: 0 });
    const part = Math.min(1, lapse.part + dt / SPIN_TIME);
    const date = this.below?.later?.(lapse.from, part) ?? null;
    if (date === null) return; // 地図をまだ読み込んでいないか、ほかの天体へ移った
    lapse.part = part;
    this.clock.set(date);
    if (this.clock.date < date) this.tell('暦の終わりの、2050年の末に着きました');
    else if (lapse.part === 1) this.tell('1年が過ぎました');
    if (this.chart.open || lapse.part === 1 || this.clock.date < date) this.tools.flip('year');
  }

  // 照準の先の読み取りと、景色に重ねる名前や線
  private stepTools(dt: number): void {
    const { heavens, tools, ruler, rig: { camera } } = this;
    const { views } = tools;
    const at = this.aimed();
    const ground = at?.inside ? null : at;
    if (!this.free.surface) this.region!.globe(this.near)?.pick(at);
    const sight = at ? null : this.aimedSky();
    if (sight) tools.readSky(sight, this.perDegree, this.guide.north(this.camFwd, camera));
    else {
      const { perKm, north } = at ? this.scaleAt(at) : { perKm: 1, north: 0 };
      tools.read(at, at && this.nameAt(at), perKm, north);
    }
    this.hold(at?.craft ?? null, dt);
    const discs = this.discs();
    const starry = heavens.group.visible && !this.voyage;
    heavens.highlight(starry && views.figures && !at && !this.veiled(this.camFwd, discs) ? this.guide.constellation(this.camFwd) : null);
    heavens.draw(starry && views.figures, starry && views.circles);
    const shut = !this.chart.open;
    this.labels.update(dt, camera, this.view, { names: views.names && shut, parts: (views.inside || views.field || this.seen?.layer === 'sun') && shut, craft: views.craft && shut }, starry && (views.figures || views.circles) && shut ? () => ({
      names: this.guide.names(views.figures, views.circles, this.free.surface !== null, discs, heavens.chosen),
      hides: (way) => this.veiled(way, discs),
    }) : null);
    ruler.use(this.seen);
    ruler.update(dt, camera, this.view, ground, ruler.choosing && this.pointer ? this.groundAt(this.pointer.x, this.pointer.y) : ground);
  }

  // 照準を少しのあいだ合わせた探査機の解説を出し、照準が大きく離れるまで、出したままにする。
  // 自動操縦で通り過ぎる印や、着いたときにたまたま照準の先にある印では、照準を合わせ直すまで出さない
  private hold(one: Mission | null, dt: number): void {
    const { approaching } = this.free;
    const passing = this.voyage !== null || this.transition !== null || (approaching !== null && approaching !== one?.name);
    this.eyed = { one, time: passing ? -Infinity : one && one === this.eyed.one ? this.eyed.time + dt : 0 };
    if (one && this.eyed.time > HOLD_TIME) this.held = one;
    if (!this.held || one === this.held) return;
    const { camera } = this.rig;
    const to = new THREE.Vector3();
    const facing = this.tools.views.craft && !this.free.surface && this.seen?.sites?.some((site) => site.one === this.held) ? this.seen.find(crafts()!.spotOf(this.held)!, camera.position, to) : -1;
    if (facing < 0 || to.sub(camera.position).angleTo(this.camFwd) > THREE.MathUtils.degToRad(HOLD_REACH / this.perDegree)) this.held = null;
  }

  // いま見えている印の種類の、名前と色
  private markKinds(): (readonly [name: string, color: string])[] {
    const { MARKS, markOf } = crafts()!;
    const kinds: string[] = this.seen!.sites!.map(({ one }) => markOf(one));
    return Object.entries(MARKS).flatMap(([kind, { name, color }]) => (kinds.includes(kind) ? [[name, color] as const] : []));
  }

  // ---- 星空(FR-77) ------------------------------------------------------
  // 空に見える、大きさのある天体
  private discs(): Disc[] {
    const region = this.region!;
    const { surface } = this.free;
    const sun = surface?.sunDir ?? region.sun;
    const out = [sunDisc(sun, region.au)];
    const put = (name: string, way: THREE.Vector3, half: number, km: number, marked: boolean) => out.push({ name, way, half, km, lit: (1 - way.dot(sun)) / 2, marked });
    if (surface) {
      if (surface.kind !== 'moon' || !surface.sky) return out;
      const way = moonAt(surface.sky.date).negate();
      const km = way.length();
      put('地球', way.divideScalar(km).applyQuaternion(surface.sky.turn), Math.asin(BODIES.earth.equator / km), km, false);
    } else {
      for (const { name, pos, radius } of region.bodies) {
        const way = pos.clone().sub(this.rig.camera.position);
        const far = way.length();
        put(name, way.divideScalar(far), Math.asin(Math.min(1, radius / far)), far * KM_PER_UNIT, true);
      }
    }
    return out;
  }

  // その向きの星が、手前の天体や地面に隠れているか
  private veiled(way: THREE.Vector3, discs: readonly Disc[]): boolean {
    const { surface } = this.free;
    const { position } = this.rig.camera;
    if (surface) return surface.hides?.(way, position) ?? false;
    return discs.some((disc) => disc.lit !== null && way.angleTo(disc.way) < disc.half) || !!this.seen?.ringAt?.(position, way);
  }

  // 空での1度の長さ(px)
  private get perDegree(): number {
    return (this.view.y * Math.PI) / (360 * Math.tan(THREE.MathUtils.degToRad(this.rig.camera.fov / 2)));
  }

  // 照準の先の、星や惑星。星空が見えていないか、地面に向いていれば null
  private aimedSky(): Sight | null {
    const { camera } = this.rig;
    const way = camera.getWorldDirection(this.camFwd);
    if (!this.heavens.group.visible || this.voyage) return null;
    const ring = this.seen?.ringAt?.(camera.position, way);
    if (ring) return { title: `土星の輪 ${ring.name}`, facts: `土星の中心から ${distanceText(ring.km)}`, spot: '', note: '' };
    if (this.free.surface && this.veiled(way, [])) return null;
    const sight = this.guide.read(way, THREE.MathUtils.degToRad(AIM_REACH / this.perDegree), this.discs());
    return sight && { ...sight, note: [sight.note, this.skyTime].filter(Boolean).join('。') };
  }

  // 日ざしの動かない地表で、いつの空かを示す言葉
  private get skyTime(): string {
    const still = this.free.surface?.sky;
    return still ? `日ざしの向きが地形の光と合う、${timeText(still.date)}の空` : '';
  }

  // 名前で選んだ星のほうを向く
  private gaze({ name, way }: Find): void {
    if (this.transition || this.voyage || !this.heavens.group.visible) return;
    const discs = this.discs();
    const near = discs.find((disc) => disc.name === name);
    const to = near?.way ?? way();
    if (this.free.surface) {
      if (this.veiled(to, [])) return this.tell(`${name}は、地平線の下です`);
    } else {
      const front = discs.find((disc) => disc.lit !== null && disc.km < (near?.km ?? Infinity) && to.angleTo(disc.way) < disc.half);
      if (front) this.tell(`${name}は、${front.name}の向こう側です`);
    }
    if (!near && !this.tools.views.figures) this.tools.flip('figures');
    this.free.gaze(name, to);
  }

  // 測り始める。始めた後は、照準の先に点を決める。小さな画面では、測る道具に重なる解説を閉じる
  private measure(): void {
    if (this.compact.matches) this.card.close();
    this.ruler.press();
  }

  private nameAt(at: Readout): Named | null {
    if (at.inside) return null;
    const { mean } = BODIES[this.seen!.kind];
    return placeAt(this.places, at, mean, this.free.surface ? 0.03 : Math.min(4, 0.05 * mean));
  }

  // ---- リンクと画像(FR-75) ----------------------------------------------
  // いま上にいる天体や地表。緯度と経度のない地表では null
  private get below(): Charted | null {
    const { surface } = this.free;
    return surface ? surface.chart ?? null : this.region!.globe(this.near)!;
  }

  // その地点での、真上と北と東の向き。緯度と経度のない地表では、どこでも同じ
  private axesAt(spot: Spot): [up: THREE.Vector3, north: THREE.Vector3, east: THREE.Vector3] {
    const [up, north] = [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1)];
    this.below?.axes(spot, up, north);
    return [up, north, new THREE.Vector3().crossVectors(north, up)];
  }

  // いる所と、見ている向き。リンクと同じ表し方で返す
  private standing(): Pick<Link, 'at' | 'look'> {
    const { surface, pos } = this.free;
    let at: Link['at'];
    if (surface) {
      const spot = surface.over?.(pos);
      at = spot ? [spot.lat, spot.lon, pos.y] : [pos.x, pos.z, pos.y];
    } else {
      const { figure, group } = this.region!.globe(this.near)!;
      const { pos: centre, radius } = this.body(this.near)!;
      const from = pos.clone().sub(centre).applyQuaternion(group.quaternion.clone().invert());
      const spot = figure.spot(from);
      at = [spot.lat, spot.lon, (from.length() - radius * figure.place(spot, new THREE.Vector3()).length()) * KM_PER_UNIT];
    }
    const [up, north, east] = this.axesAt({ lat: at[0], lon: at[1] });
    const way = this.rig.camera.getWorldDirection(new THREE.Vector3());
    const { radToDeg, euclideanModulo, clamp } = THREE.MathUtils;
    return { at, look: [euclideanModulo(radToDeg(Math.atan2(way.dot(east), way.dot(north))), 360), radToDeg(Math.asin(clamp(way.dot(up), -1, 1)))] };
  }

  // リンクの位置と向きに置く。地表では、地面より上に
  private stand({ at: [a, b, high], look: [heading, tilt] }: Link, surface: Surface | null): void {
    const { degToRad, clamp } = THREE.MathUtils;
    const pos = new THREE.Vector3();
    if (surface) {
      const { x, z } = surface.locate?.({ lat: a, lon: b }) ?? { x: clamp(a, -FARTHEST, FARTHEST), z: clamp(b, -FARTHEST, FARTHEST) };
      pos.set(x, Math.max(high, surface.heightAt(x, z) + 2), z);
    } else {
      const { figure, group } = this.region!.globe(this.near)!;
      const { pos: centre, radius } = this.body(this.near)!;
      figure.place({ lat: a, lon: b }, pos);
      pos.setLength(pos.length() * radius + Math.max(high, 1) / KM_PER_UNIT).applyQuaternion(group.quaternion).add(centre);
    }
    this.free.surface = surface;
    const [up, north, east] = this.axesAt({ lat: a, lon: b });
    const [turn, flat] = [degToRad(heading), Math.cos(degToRad(tilt))];
    const way = up.multiplyScalar(Math.sin(degToRad(tilt))).addScaledVector(north, flat * Math.cos(turn)).addScaledVector(east, flat * Math.sin(turn));
    this.free.reset({ pos, look: pos }, surface);
    this.free.face(way);
  }

  // いまの景色を開き直せるリンク
  private linkHere(): string {
    const { surface } = this.free;
    const { views } = this.tools;
    const landing = surface ? undefined : this.picks.get(this.near as LandKind);
    return location.href.replace(/#.*$/, '') + encode({
      orbit: surface ? null : this.near,
      land: surface?.id ?? null,
      ...this.standing(),
      date: this.clock.date,
      layer: this.seen && this.seen.layer !== 'look' ? this.seen.layer : undefined,
      views: this.seen || this.heavens.group.visible ? LINKED.filter((view) => views[view] && !(SPACE_VIEWS.includes(view) && surface)) : undefined,
      line: this.ruler.line,
      site: landing === this.firstLanding(this.near) ? undefined : landing?.surface.id,
      cut: surface ? null : this.region!.globe(this.near)!.facing,
      sight: this.trail?.stop?.id,
    });
  }

  private firstLanding(kind: BodyKind): Landing | undefined {
    return this.landings.find(({ surface }) => surface.kind === kind);
  }

  // リンクの景色を開く。読めないリンクなら、何もしない
  private openLink(link: Link | null): void {
    const named = link && this.landings.find(({ surface: { id } }) => id === (link.land ?? link.site));
    if (!link || (link.land && !named)) return;
    const kind = link.land ? named!.surface.kind : link.orbit!;
    this.returnToMenu(false);
    this.chart.show(false);
    this.hud.showSources(false);
    this.clock.set(link.date);
    const landing = named?.surface.kind === kind ? named : this.firstLanding(kind);
    if (landing) this.pick(landing);
    if (landing !== named) this.chosen = null;
    this.globe.spin.angle = spinFacing(this.landing('earth').spot!.lon, 0);
    this.beginFree(kind);
    this.near = kind;
    const { views } = this.tools;
    for (const view of LINKED) if (link.views && views[view] !== link.views.includes(view)) this.tools.flip(view);
    if (link.land) this.transition = { surface: named!.surface, down: true, cover: 1, swapped: false, waited: 0, link };
    else {
      this.stand(link, null);
      this.restore(link);
      if (link.sight) void this.openTrail(link.sight, false);
    }
  }

  // リンクの地図の種類と、切り口の向きと、測った線を出す
  private restore({ layer, line, cut, views }: Link): void {
    const { below } = this;
    if (!below) return;
    if (cut && views?.includes('inside') && !this.free.surface) this.region!.globe(this.near)!.slice(cut);
    if (layer && (below.layers as readonly string[]).includes(layer)) below.setLayer(layer as Layer);
    if (!line) return;
    this.ruler.use(below);
    this.ruler.show(below.kind, line);
  }

  // ---- 実習(FR-84)で測る ------------------------------------------------
  // 画面から読み取れる、いまの様子
  private probe(): ReturnType<Stage['probe']> {
    const { camera } = this.rig;
    const ready = this.mode === 'free' && this.seen !== null && !this.transition && !this.voyage;
    const at = ready ? this.aimed() : null;
    const aim = at?.inside ? null : at;
    return {
      ready, aim, here: this.here, air: this.outside, rule: this.ruler.state,
      ring: ready && !at ? this.seen!.ringAt?.(camera.position, camera.getWorldDirection(this.camFwd)) ?? null : null,
      north: aim ? THREE.MathUtils.radToDeg(this.scaleAt(aim).north) : 0,
      sun: ready && !this.free.surface ? this.region!.noonOn(this.near) : null,
    };
  }

  // 見下ろしている所を変えずに、日時だけを移す。天体が自転して、別の所の上へ来てしまわないように
  private shift(date: number): void {
    const here = this.region && !this.free.surface ? { ...this.standing(), orbit: this.near, land: null, date } : null;
    this.clock.set(date);
    if (!here) return;
    this.region!.move(this.clock.date);
    this.stand(here, null);
  }

  private copyLink(): void {
    if (!this.region || this.voyage) return;
    const link = this.linkHere();
    const show = () => window.prompt('この景色を開くリンク', link); // 写せないブラウザでは、選んで写せるように出す
    if (navigator.clipboard) navigator.clipboard.writeText(link).then(() => this.tell('この景色を開くリンクをコピーしました'), show);
    else show();
  }

  private tell(words: string): void {
    this.toast.textContent = words;
    this.toast.classList.add('on');
    window.clearTimeout(this.toasting);
    this.toasting = window.setTimeout(() => this.toast.classList.remove('on'), 2600);
  }

  // 保存する画像に添える、磁場の説明
  private fieldText(): string[] {
    const { near, tools: { views }, seen } = this;
    const drawn = views.field && this.tools.usable('field');
    const kind = isMagnet(near) ? near : homeOf(near);
    if (!isMagnet(kind) || !(drawn || seen?.layer === 'field')) return [];
    const { crust } = magnetOf(kind);
    return [
      `磁場: ${BODIES[kind].name}の中から生まれた磁場。${aboutField(kind).from}に合わせた式で計算した${kind === 'earth' ? `、${Math.floor(yearOf(this.clock.date))}年の値` : ''}。太陽風や、まわりを流れる電流の影響は入れていない`,
      ...(drawn ? [`磁力線: 橙は上向き、青は下向き。白い直線は自転の軸${crust ? '' : '、金色の直線は磁場の軸'}`] : []),
    ];
  }

  // 保存する画像に添える、地質図の説明
  private rockText({ by, chosen, items, note }: Keyed): string[] {
    const { scale, from, note: dated } = rocks()!.sheetOf(this.near)!;
    const only = chosen === null ? '' : `。「${items[chosen].name}」だけを塗った`;
    return [
      `地質図: ${from}をもとにした、${scale}の図。色は、土地${by === 'rock' ? `の成り立ち${only}` : `ができた時代${only}。${note}`}。明暗は、下に敷いた写真や標高の、起伏の陰影。日本語の名前は、このアプリでの呼び方`,
      ...(by === 'era' ? [`時代: ${dated}`] : []),
    ];
  }

  // 景色を大きく描き直し、縮尺・凡例・出典を付けた画像にする
  private picture(): HTMLCanvasElement {
    const { renderer, view, seen, ruler, near } = this;
    const { surface, pos } = this.free;
    this.pixelRatio = THREE.MathUtils.clamp(PICTURE / Math.max(view.x, view.y), 1, 3);
    renderer.setDrawingBufferSize(view.x, view.y, this.pixelRatio);
    renderer.render(this.scene, this.rig.camera);

    const at = this.aimed();
    const sight = at ? null : this.aimedSky();
    const { at: [lat, lon, high], look: [heading, tilt] } = this.standing();
    const fine = surface ? 4 : at ? digitsOf(at) : 1;
    const lines: string[] = [];
    const marked = this.tools.views.craft && (seen?.sites?.length ?? 0) > 0;
    const cut = !surface && this.region!.globe(near)!.facing ? INSIDES[near] : null;
    const keyed = this.below?.keyed ?? null;
    if (at?.inside) {
      const { shell, depth, r, pressure: press, density, gravity } = at.inside;
      const { name, what } = INSIDES[near].shells[shell];
      lines.push(`画像の中央: ${name}(${what})、深さ ${within(depth, depth + r)}、圧力 ${pressure(press)}(${atmospheres(press)})、密度 ${three(density)} g/cm³、重力 ${three(gravity)} m/s²。縮尺と北の向きは、ここでの値`);
    } else if (at) {
      const name = this.nameAt(at);
      const height = at.height === null ? '' : ` 標高 ${surface ? `${number(at.height)} m` : `${number(at.height / 1000, fine)} km`}`;
      lines.push(`画像の中央: ${at.craft ? `${at.craft.name}(${crafts()!.markText(at.craft)})、` : ''}${name ? `${titleOf(name)}、` : ''}${at.craft ? craftSpot(at.craft) : spotText(at, fine)}${height}${at.layer ? `、${at.layer.name} ${at.layer.bars}` : ''}${at.field ? `、磁場 ${strength(at.field.size, at.field.unit)}(伏角 ${dipText(at.field.dip)}、偏角 ${turnText(at.field.turn)})` : ''}${at.rock ? `、${unitParts(near, at.rock.unit).filter((part) => part.trim()).join('、')}${at.rock.unit ? `(元の図では ${at.rock.unit.latin})` : ''}` : ''}${at.sun ? `、${at.sun.lines.join('、')}` : ''}。縮尺と北の向きは、ここでの値`);
    } else if (sight) lines.push(`画像の中央: ${[sight.title, sight.facts, sight.spot && `${sight.spot}(2000年の座標)`].filter(Boolean).join('、')}。角度の目盛りと北の向きは、ここでの値`);
    const tall = surface?.room ? `${this.levelText()}(${number(surface.sense(pos).hpa)} hPa)` : surface ? `${surface.sea ? '海面' : '地面'}からの高さ ${inKm(pos.y - (surface.sea ? 0 : surface.heightAt(pos.x, pos.z)))}` : `高さ ${distanceText(high)}`;
    const way = surface?.chart ? `、${compass(heading)}(${number(heading)}°)の向き` : '';
    lines.push(`視点: ${this.below ? `${spotText({ lat, lon }, fine)}、` : ''}${tall}${way}${surface ? `、水平から${number(Math.abs(tilt))}°${tilt < 0 ? '下' : '上'}を見る` : ''}`);
    if (!surface && near !== 'earth') {
      const lit = seen?.lit ? '' : this.tools.views.plain ? '。夜の側も照らして描いた' : '。日ざしの向きは、この日時のもの';
      lines.push(`日時: ${timeText(this.clock.date)}${lit}`);
    }
    if (cut) lines.push(`内部: ${BASES[cut.basis]}。層の厚さは、実際と同じ比。色は、物の種類を表す印。圧力と重力は、密度からの計算`);
    if (keyed) lines.push(...this.rockText(keyed));
    if (this.below?.about) lines.push(this.below.about);
    if (at?.grain) lines.push(`データの${grainText(seen!, at.grain)}`);
    if (!surface) lines.push(...this.fieldText());
    if (marked) lines.push(`印: 探査機が降りた所や、落ちた所。丸は着陸、×は着陸の失敗、ひし形は衝突、下向きの三角は大気への突入。中が抜けた印は、位置が確かめられていない。${timeText(this.clock.date)}までに着いた物だけ`);
    if (this.skyTime) lines.push(`空: ${this.skyTime}`);
    if (surface?.room) lines.push('雲の細かな形と厚さ、下の層の色は、想像で描いたもの');
    if (ruler.line) lines.push(`AからB: ${ruler.values.join('、')}${ruler.profile ? '' : `。${ruler.lack}`}`);
    const layer = seen && seen.layers.length > 1 ? `(${seen.nameOf(seen.layer)})` : '';
    const body = BODIES[surface?.kind ?? near].name;
    const place = surface ? (surface.label.startsWith(body) ? surface.label : `${body} ${surface.label}`) : body;
    const credit = this.below?.credit ?? surface?.credit ?? '地形: 探査の結果をもとに、計算で作ったもの';
    const shot = compose({
      scene: renderer.domElement, wide: view.x, tall: view.y,
      overlay: (c) => {
        this.labels.paint(c);
        ruler.paint(c);
      },
      scale: this.scaleShown(at, sight),
      title: sight?.spot ? `${place}から見た空` : `${place}${layer}`,
      lines, legend: seen?.legend ?? null, section: ruler.profile,
      keys: [
        ...(cut ? cut.shells.map(({ name, stuff }) => [name, STUFF[stuff].color] as const).reverse() : []),
        ...(keyed ? keyed.items.filter((_, i) => keyed.chosen === null || i === keyed.chosen).map(({ name, color, more }) => [keyed.by === 'era' && more ? `${name}(${more})` : name, color] as const) : []),
        ...(marked && !cut ? this.markKinds() : []),
      ],
      sea: body === BODIES.earth.name,
      credit: `${credit}${cut ? `。内部: ${cut.sources.map(([name, url]) => `${name} ${url}`).join('、')}` : ''}${this.heavens.group.visible ? `。${STAR_CREDIT}` : ''}。コスモライナー(${location.origin}${location.pathname})で作成`,
    });
    this.pixelRatio = 0; // もとの大きさに戻して、描き直す
    this.fitCanvas();
    renderer.render(this.scene, this.rig.camera);
    return shot;
  }

  // 画像に書く縮尺。地面では長さ、空では角度
  private scaleShown(at: Readout | null, sight: Sight | null): Shot['scale'] {
    if (at) {
      const { perKm: per, north } = this.scaleAt(at);
      return { per, north, text: length };
    }
    return sight?.spot ? { per: this.perDegree, north: this.guide.north(this.camFwd, this.rig.camera), text: (long) => `${number(long)}°` } : null;
  }

  // 地面のない惑星での、機体の高さ
  private levelText(): string {
    const { y } = this.free.pos;
    return `1,000 hPaの面から ${y < 0 ? '−' : '+'}${inKm(Math.abs(y))}`;
  }

  private takePicture(): void {
    if (!this.region || this.voyage || this.transition) return;
    const { surface } = this.free;
    const name = `cosmoliner-${surface ? `${surface.kind}-${surface.id}` : this.near}-${stamp(new Date())}.png`;
    this.picture().toBlob((data) => {
      if (data) void save(name, data, this.controls.touch).then((done) => { if (done) this.tell('画像を書き出しました'); });
    }, 'image/png');
  }

  // forget: 開いたリンクを、アドレスから消すか
  private returnToMenu(forget = true): void {
    if (forget && location.hash) history.replaceState(null, '', location.pathname + location.search);
    if (forget) this.chart.quit();
    this.trail?.close();
    this.ruler.close();
    for (const surface of this.surfaces) surface.close?.();
    this.voyage?.region.close();
    this.voyage = null;
    this.watch(null);
    this.region?.close();
    this.region = null;
    this.free.widen = 0;
    this.chosen = null;
    this.errand = null;
    this.bound = null;
    this.quest = null;
    this.held = null;
    this.mode = 'tour';
    this.started = false;
    this.ended = false;
    this.paused = false;
    this.transition = null;
    this.letGo();
    this.hud.setFreeMode(false);
    this.hud.setPaused(false);
    this.hud.showEnd(false);
    this.hud.setHaze(0);
    this.hud.setEntryGlow(0);
    this.hud.setFade(0);
    this.hud.showStart(true);
    this.rig.recenter();
    this.seek(0);
  }

  // 表示する世界を1つに絞り、空をそれに合わせる
  private show(world: THREE.Group | Surface): void {
    const surface = world instanceof THREE.Group ? null : world;
    const group = surface ? surface.group : world;
    for (const g of [this.worldA, this.worldB, this.freeWorld, ...this.surfaces.map((s) => s.group)]) {
      g.visible = g === group;
    }
    const { camera } = this.rig;
    const region = this.mode === 'free' ? this.region : null;
    // 宇宙では、遠い衛星の軌道の向こうまで描く。小さな衛星に寄ったときは、手前の面も近づける
    const [near, far] = surface?.range ?? (region
      ? [2 ** Math.floor(Math.log2(THREE.MathUtils.clamp(0.15 * this.free.gap, 0.001, SHORT_RANGE[0]))), 2 * region.depth] : SHORT_RANGE);
    if (camera.near !== near || camera.far !== far) {
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    surface?.sky?.set(this.clock.date);
    surface?.follow(camera, this.mode === 'tour', this.detail);
    this.skybox.scale.setScalar(surface?.wide ? (0.95 * far) / SHELL : surface ? 2 : (2 * far) / SHORT_RANGE[1]); // 星は、いちばん遠い山や衛星より奥に置く

    // 太陽を、惑星や地形に当たる光の向きに合わせる。空気のある地表には、自前の空がある
    const sun = surface ? surface.sunDir : region?.sun ?? LIGHT_DIR;
    this.skybox.visible = sun !== null;
    if (sun) this.skybox.quaternion.setFromUnitVectors(LIGHT_DIR, sun);
    this.sunlight.scale.setScalar(1500 * THREE.MathUtils.clamp(1 / (surface && !surface.wide ? 1 : region?.au ?? 1), 0.12, 1.8)); // 遠い惑星ほど、太陽は小さく見える
    this.skybox.position.copy(camera.position);
    this.decor.visible = !region;
    this.heavens.group.visible = region !== null && sun !== null;
  }

  // 星空を、いる場所とその時刻に合わせる
  private stepSky(dt: number): void {
    const { heavens, rig: { camera } } = this;
    if (!heavens.group.visible) return;
    const { surface } = this.free;
    const still = surface?.sky;
    if (still) heavens.group.quaternion.copy(still.turn);
    else this.region!.turning(heavens.group.quaternion);
    heavens.see(surface?.kind ?? this.near, still?.date ?? this.clock.date);
    heavens.update(dt, camera, surface ? (surface.wide ? 0.95 * camera.far : null) : (9200 / SHORT_RANGE[1]) * camera.far, (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / this.view.y);
  }

  // 降りられる距離にある天体の地表
  private surfaceInRange(): Surface | null {
    const body = this.body(this.near);
    if (!body || this.free.pos.distanceTo(body.pos) >= Math.max(body.radius * (1 + DESCEND_RANGE), ARRIVE_RANGE * body.view)) return null;
    return this.surfaceOf(body.kind) ?? null;
  }

  private landing(kind: LandKind): Landing {
    return this.picks.get(kind)!;
  }

  // その天体の地表。まだ降りられない惑星では undefined
  private surfaceOf(kind: BodyKind): Surface | undefined {
    return this.picks.get(kind as LandKind)?.surface;
  }

  // いまいる所から降りられる場所
  private landingsHere(): Landing[] {
    const kind = this.surfaceInRange()?.kind;
    return this.landings.filter(({ surface }) => surface.kind === kind);
  }

  // 降りる場所を替える。前の場所のデータは手放す
  private pick(landing: Landing): void {
    const { kind } = landing.surface;
    if (landing !== this.landing(kind)) this.landing(kind).surface.close?.();
    this.picks.set(kind, landing);
    this.chosen = landing;
  }

  // 降りる場所を選んで、その上空へ向かう。地球では、そこが昼の側へ来るように地球が回る
  private choose(landing: Landing): void {
    if (this.free.surface || this.transition || this.voyage) return;
    this.seal();
    this.pick(landing);
    const { surface: { kind }, name, spot } = landing;
    if (kind === 'earth') this.free.hover(name, this.above(landing), kind);
    else if (spot) this.flyOver(kind, name, spot, HOVER_RANGE * this.body(kind)!.radius);
  }

  // いる天体のほかの、降りる場所のデータを手放す
  private tidy(here: BodyKind | null): void {
    for (const [kind, { surface }] of this.picks) if (kind !== here) surface.close?.();
  }

  // 地球の中心から見た、降りる場所の向き。地球が回り終えて、そこが正午になったときのもの
  private noonAt({ spot }: Landing): THREE.Vector3 {
    const lat = THREE.MathUtils.degToRad(spot!.lat);
    return new THREE.Vector3(Math.cos(lat), Math.sin(lat), 0).applyQuaternion(this.globe.group.quaternion);
  }

  private above(landing: Landing): Pose {
    return orbitSpawn(this.body('earth')!, this.noonAt(landing));
  }

  private turnGlobe(dt: number): void {
    const { spin } = this.globe;
    const left = spinFacing(this.landing('earth').spot!.lon, 0) - spin.angle;
    spin.angle += (left - 2 * Math.PI * Math.round(left / (2 * Math.PI))) * (1 - Math.exp(-2.4 * dt));
  }

  // 宇宙→地表
  private tryDescend(): void {
    if (this.mode !== 'free' || this.free.surface || this.transition || this.voyage) return;
    const surface = this.surfaceInRange();
    if (!surface) return;
    this.seal();
    this.transition = { surface, down: true, cover: 0, swapped: false, waited: 0 };
    this.free.dive(this.body(surface.kind)!);
  }

  // 地表→宇宙
  private tryAscend(): void {
    const surface = this.free.surface;
    if (this.mode !== 'free' || !surface || this.transition || this.voyage) return;
    this.transition = { surface, down: false, cover: 0, swapped: false, waited: 0 };
    this.free.climb();
  }

  private changeWorld(): void {
    const ground = this.trail?.stop?.ground;
    if (this.free.surface) this.tryAscend();
    else if (ground) this.landAt(ground);
    else this.tryDescend();
  }

  private stepTransition(dt: number): void {
    const tr = this.transition;
    if (!tr) return;
    if (tr.swapped) {
      tr.cover = Math.max(0, tr.cover - dt / 0.7);
      if (tr.cover === 0) this.transition = null;
    } else {
      tr.cover = Math.min(1, tr.cover + dt / 0.5);
      if (tr.cover === 1 && (!tr.down || tr.surface.ready)) {
        tr.swapped = true;
        if (tr.down) {
          const { surface, link } = tr;
          const start = surface.spawn();
          const high = surface.room?.(start.pos) ?? start.pos.y - surface.heightAt(start.pos.x, start.pos.z);
          if (link) {
            this.stand(link, surface);
            this.restore(link);
          } else this.free.reset(start, surface, surface.wide ? 0.1 * high : surface.cruise ? 60 : 140);
          this.touchdown.copy(start.pos);
          this.home = surface.room ? high : Math.max(HOME_REACH, surface.wide ? 3 * high : 0); // 雲の層の間では、近くの層の解説を先に出す
        } else this.leaveFor(tr.surface);
      } else if (tr.cover === 1) tr.waited += dt;
    }
    this.hud.setHaze(tr.cover, tr.surface.kind);
    const { progress } = tr.surface;
    const waiting = !tr.swapped && tr.waited > 0.3 && progress !== undefined;
    this.hud.setLoading(waiting ? `${tr.surface.label}の地図を読み込んでいます ${Math.floor(100 * progress)}%` : null, tr.surface.credit);
  }

  // 天体を見下ろす軌道へ出る。実在の場所では、いた所の上空
  private leaveFor(surface: Surface): void {
    const { kind } = surface;
    const body = this.body(kind)!;
    const landing = this.landing(kind);
    const spot = this.free.surface === surface ? surface.over?.(this.free.pos) : landing.spot;
    const pose = kind === 'earth' ? this.above(landing) : spot ? this.over(kind, spot, HOVER_RANGE * body.radius) : orbitSpawn(body);
    this.free.reset(pose, null, -(kind === 'earth' ? 1 : 0.3) * body.radius); // 惰性で流れても、また降りられる距離にとどめる
  }

  // 地図の読み込みを待つのをやめて、宇宙へ戻る
  private giveUp(): void {
    const tr = this.transition;
    if (!tr || tr.swapped) return;
    tr.swapped = true;
    this.leaveFor(tr.surface);
  }

  private setQuality(q: 'high' | 'low'): void {
    this.quality = q;
    this.pace?.reset();
    this.fitCanvas();
    this.hud.setQualityLabel(q.toUpperCase());
  }

  private toggleQuality(): void {
    this.setQuality(this.quality === 'high' ? 'low' : 'high');
  }

  private get detail(): Detail {
    if (this.quality === 'low') return 'lite';
    return Math.min(this.view.x, this.view.y) < SMALL_SCREEN ? 'coarse' : 'full';
  }

  // 解像度を自動で下げてよいか。PCのツアーの景色は、遅い機器でも変えない
  private get paced(): boolean {
    return this.mode === 'free' || this.controls.touch;
  }

  // 画面の大きさと解像度を、描く前に毎回合わせる。スマホでは、向きを変えた直後の resize イベントで得られる大きさが、まだ古いことがある
  private fitCanvas(): void {
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement;
    const full = this.quality === 'high' ? Math.min(window.devicePixelRatio, 2) : 1;
    const ratio = Math.max(Math.min(full, 0.6), full * (this.paced ? this.pace?.scale ?? 1 : 1));
    if (w === this.view.x && h === this.view.y && ratio === this.pixelRatio) return;
    this.view.set(w, h);
    this.pixelRatio = ratio;
    this.renderer.setDrawingBufferSize(w, h, ratio);
    this.rig.camera.aspect = w / h;
    this.rig.camera.updateProjectionMatrix();
  }

  private togglePause(): void {
    if (this.mode !== 'tour' || !this.started || this.ended) return;
    this.paused = !this.paused;
    this.hud.setPaused(this.paused);
  }

  // 押したままのキーや、触れたままの指を、離したことにする
  private letGo(): void {
    this.controls.release();
    this.free.clearKeys();
  }

  private bindKeys(): void {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return; // ブラウザの操作(Ctrl+C など)
      if (this.chart.open) {
        if (e.code === 'Escape' || e.code === 'KeyN') this.chart.show(false);
      } else if (e.code === 'Escape' && this.ruler.active) {
        this.ruler.close();
      } else if (e.code === 'Escape' && this.trail?.posts) {
        this.trail.close();
      } else if (e.code === 'Escape' || e.code === 'KeyM') {
        if (this.started) this.returnToMenu();
        else if (this.hud.readingSources) this.hud.showSources(false);
      } else if (e.code === 'KeyQ') {
        this.toggleQuality();
      } else if (e.code === 'KeyV') {
        if (!e.repeat) this.soundPanel.toggle();
      } else if (this.mode === 'free') {
        if (e.code === 'KeyG') { this.changeWorld(); return; }
        if (e.code === 'KeyI') { if (!e.repeat) this.card.toggle(); return; }
        if (e.code === 'KeyT') { if (!e.repeat) this.card.toggleAir(); return; }
        if (e.code === 'KeyN') { if (!e.repeat) this.chart.show(true, this.here); return; }
        if (e.code === 'KeyL') { if (!e.repeat) this.tools.next(); return; }
        if (e.code === 'KeyH') { if (!e.repeat && this.seen) this.measure(); return; }
        if (e.code === 'KeyC') { if (!e.repeat) this.copyLink(); return; }
        if (e.code === 'KeyP') { if (!e.repeat) this.takePicture(); return; }
        if (e.code === 'Digit1' || e.code === 'Numpad1') {
          if (e.repeat) return;
          if (this.trail?.posts) this.trail.close();
          else void this.openTrail();
          return;
        }
        const view = VIEW_KEYS[e.code];
        if (view) {
          if (e.repeat) return;
          if (this.tools.usable(view)) this.tools.flip(view);
          else if (view === 'field' && this.seen && !this.free.surface) this.tell(`${BODIES[this.near].name}が自分で作る磁場は、見つかっていません`);
          else if (view === 'craft' && this.seen && !this.free.surface) this.tell(this.near === 'earth' ? '地球に戻った探査機は、載せていません' : `${BODIES[this.near].name}に降りた探査機は、ありません`);
          return;
        }
        if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
        this.free.setKey(e.code, true);
      } else if (e.code === 'Space') { // ここから下はツアーモード
        if (this.started && !this.ended) { e.preventDefault(); this.togglePause(); }
      } else if (e.code === 'KeyC') {
        this.rig.recenter();
      } else if (e.code === 'KeyR') {
        if (this.started) this.replayTour();
      }
    });
    window.addEventListener('keyup', (e) => {
      if (this.mode === 'free') this.free.setKey(e.code, false);
    });
    // ほかのアプリや窓へ移ったあとに離しても、伝わってこない
    window.addEventListener('blur', () => this.letGo());
  }

  private update(dt: number): void {
    this.awake.keep(this.mode === 'tour' && this.started && !this.paused && !this.ended);
    this.sound.hold(this.paused);
    this.shared.uTime.value += dt;
    for (const p of this.planets) p.update(dt);
    this.clock.tick(dt);
    this.chart.update(dt);

    if (this.mode === 'free') {
      this.updateFree(dt);
    } else {
      if (this.started && !this.paused && !this.ended) {
        this.tourTime = Math.min(this.tourTime + dt, TOUR_LENGTH);
      }
      this.applyTour(dt);
    }

    this.dust.update(this.rig.camera.position);
    this.warp.update(dt);
    this.renderer.render(this.scene, this.rig.camera);
  }

  // ---- フリーフライトの毎フレーム更新 ------------------------------------
  private updateFree(dt: number): void {
    this.stepTransition(dt);
    const { charge, warp } = this.stepVoyage(dt);
    this.warp.setIntensity(warp);
    this.free.widen = 18 * warp + 4 * charge;
    const tele = this.free.update(dt, this.rig.camera, this.comfort);
    const surface = this.free.surface;
    this.stepRegion(dt, tele.body);
    const region = this.region!;
    this.show(surface ?? this.freeWorld);
    this.stepSky(dt);
    this.stepTools(dt);
    this.dust.points.visible = this.quality === 'high' && !surface;
    this.dust.fade(THREE.MathUtils.smoothstep(tele.speed, 60, 400));

    // 降下/上昇の操作ガイド(FR-22)
    let prompt: string | null = null;
    if (surface) {
      prompt = '上昇して軌道へ';
      // 高く昇りすぎたときや、描ける範囲の果てまで来たときは、自動で離脱
      if (tele.altitude > surface.ceiling || surface.strayed?.(this.free.pos)) this.tryAscend();
      if (surface.bottom) {
        const least = surface.clearance!(this.free.pos.x, this.free.pos.z);
        if (!this.bottomed && tele.altitude < 1.02 * least) this.tell(surface.bottom);
        this.bottomed = tele.altitude < (this.bottomed ? 2 : 1.02) * least;
      }
    } else {
      // 近づいていく天体の地形を、着く前に用意しておく
      const next = this.surfaceOf(tele.body.kind);
      const early = tele.body.kind === 'earth' ? PREPARE_RANGE : PREPARE_SITE;
      if (next && (next.progress === undefined || this.chosen?.surface === next || this.transition || tele.bodyDist < tele.body.radius * early)) next.prepare();
      this.tidy(tele.body.kind);
      const below = this.surfaceInRange();
      if (below) prompt = this.controls.touch ? 'ここへ降下' : `${below.label}へ降下`; // 指で使う小さな画面では、すぐ上の一覧に、選んだ場所の名前がある
      if (region.kind === 'earth') this.turnGlobe(dt);
      if (this.errand && this.seen && !this.transition) {
        const place = this.errand;
        this.errand = null;
        this.goTo(place);
      }
      if (this.bound && !this.transition && !this.voyage) {
        const body = this.body(this.bound);
        this.bound = null;
        if (body) this.headTo(body);
      }
      if (this.quest && !this.transition && !this.voyage) {
        const { at, run } = this.quest;
        if (this.seen?.kind === at || !this.free.approaching) this.quest = null; // 途中で向かうのをやめたときも、忘れる
        if (this.seen?.kind === at) run();
      }
    }
    this.trail?.update();
    const here = this.transition || this.voyage || surface || this.clock.still || this.trail?.posts ? [] : this.landingsHere(); // 実習や見どころの間は、その帯に場所をゆずる
    this.hud.setLandings(here.length > 0 ? ['★ 見どころ', ...here.map(({ name }) => name)] : null, 1 + here.findIndex((landing) => landing === this.picks.get(landing.surface.kind)));

    // HUDテレメトリ
    const diving = tele.depth > 0;
    this.hud.setPhase(surface ? `${surface.label} ${diving ? '潜航中' : '飛行中'}` : '自由飛行');
    const trip = this.voyage?.arrived === null ? this.voyage : null;
    const speed = tele.speed * KM_PER_UNIT; // 宇宙での速さ(km/s)
    this.hud.setFreeHud({
      speedText: trip && warp > 0 ? Math.round((trip.au * AU_KM) / LIGHT_SPEED / (WARP_OUT - WARP_IN)).toLocaleString('ja-JP')
        : surface ? (tele.speed < 1000 ? `${Math.round(tele.speed * 3.6)}` : (tele.speed / 1000).toFixed(1)) : speed < 10000 ? Math.round(speed).toLocaleString('ja-JP') : (speed / 10000).toFixed(1),
      speedUnit: trip && warp > 0 ? 'c(光速比)' : diving ? 'km/h' : surface ? `${tele.speed < 1000 ? 'km/h' : 'km/s'}${surface.room ? '(対気)' : '(対地)'}` : speed < 10000 ? 'km/s' : '万km/s',
      targetName: trip ? `${BODIES[trip.kind].name}へワープ` : surface ? surface.label : tele.body.name,
      targetDist: trip ? distanceText(trip.au * AU_KM)
        : diving ? `水深 ${Math.round(tele.depth)} m`
        : surface?.room ? this.levelText()
        : surface ? `${surface.sea ? '高度' : '対地高度'} ${tele.altitude < 10000 ? `${Math.round(tele.altitude)} m` : inKm(tele.altitude)}`
        : `${tele.bodyDist < tele.body.radius * 60 ? '高度' : '距離'} ${distanceText(tele.bodyDist * KM_PER_UNIT)}`,
      boosting: tele.boosting,
      approaching: trip || !tele.approaching ? null : `${tele.approaching} ${this.free.gazing ? 'のほうを向いています' : 'へ接近中'}`,
      prompt: this.transition || this.voyage ? null : prompt,
    });
    if (trip) this.hud.setWarp(warp > 0 ? 1 : charge, warp > 0 ? 'JUMP' : 'CHARGE', warp > 0 ? 'warp' : 'charge');
    else {
      this.hud.setStatusText(
        tele.approaching ? 'AUTO' : tele.boosting ? 'BOOST' : diving ? 'DIVE' : surface?.room ? 'CLOUDS' : surface ? 'TERRAIN' : 'FREE',
        !surface && speed > 0.01 * LIGHT_SPEED ? `光速の${Math.round((100 * speed) / LIGHT_SPEED)}%` : '',
      );
    }
    this.hud.setPlanet((trip?.region ?? region).kind);

    this.projectMarkers(surface);
    if (this.card.show(this.transition || trip || this.clock.still ? null : this.placeNearby(surface))) this.sound.play('navi'); // 実習の間は、答えの書いてある解説を出さない
    const { pos } = this.free;
    const outside = surface ? surface.sense(pos) : hullAt(pos, region.bodies, region.au, region.sun);
    this.outside = outside;
    this.gauges.show(outside, dt);
    this.card.feel(outside, diving ? tele.depth : outside.at ?? pos.y / 1000);
    this.soundFree(tele, surface, outside.hpa, charge, warp);
  }

  // 解説を出す場所。宇宙では見渡せる距離にある天体、地表では、見渡せる所まで近づいた見どころ。星座を出している間は、星空。探査機の印に照準を合わせている間は、その探査機。切り開いている間は、その天体の内部。地質図を出している間は、その天体の地質。日当たりの地図を出している間は、その天体の季節。磁力線や磁場の地図を出している間は、その天体の磁場。印を出している間は、その天体の探査
  private placeNearby(surface: Surface | null): string | null {
    const stop = this.trail?.place; // 見どころをめぐる間は、その解説
    if (stop && !this.held && !this.region!.globe(this.near)!.facing) return stop;
    if (this.tools.views.figures && this.heavens.group.visible) return '星空';
    if (!surface) {
      const { name, pos, view } = this.body(this.near)!;
      const globe = this.region!.globe(this.near)!;
      if (this.held) return this.held.name;
      if (globe.facing) return insideTitle(this.near);
      if (this.free.pos.distanceTo(pos) >= CARD_RANGE * view) return null;
      if (globe.keyed) return rockTitle(this.near, globe.keyed.by);
      if (globe.layer === 'sun' && daylight()) return seasonTitle(this.near);
      if ((this.tools.views.field || globe.layer === 'field') && hasField(this.near)) return fieldTitle(this.near);
      return this.tools.views.craft && this.sited.length > 0 ? craftTitle(this.near) : name;
    }
    const { pos: eye, approaching, gazing } = this.free;
    const bound = gazing ? null : approaching; // 自動操縦の途中で通り過ぎるだけの場所は、出さない
    const apart = (spot: THREE.Vector3) => {
      surface.wrap(this.projV.copy(spot).sub(eye));
      return this.projV.length();
    };
    let place: string | null = null;
    let nearest = 1;
    if (bound === null && surface.label in CARDS) {
      const share = eye.distanceTo(this.touchdown) / this.home;
      if (share < nearest) [place, nearest] = [surface.label, share];
    }
    for (const { name, card = name, pos, from } of surface.landmarks) {
      if ((bound !== null && bound !== name) || !(card in CARDS)) continue;
      const reach = Math.max(LANDMARK_NEAR, 1.15 * pos.distanceTo(from)) * (card === this.place ? CARD_KEEP : 1);
      const share = Math.min(apart(pos), 2 * apart(from)) / reach; // 見渡せる所に着いたら、ほかの見どころのほうが近くても、そこから見渡す物の解説を出す
      if (share < nearest) [place, nearest] = [card, share];
    }
    return this.place = place;
  }

  private soundFree({ pace, thrust, altitude, depth }: FlightTelemetry, surface: Surface | null, hpa: number, charge: number, warp: number): void {
    const { transition: tr } = this;
    // 海面の近くを上下しても、曲が何度も替わらないようにする
    this.deep = depth > (this.deep ? 50 : 90);
    const mood: MoodName = !surface ? 'space' : this.deep ? 'deep'
      : ({ earth: surface.sea ? 'sea' : 'city', moon: 'moonland', mars: 'marsland', mercury: 'moonland', venus: 'marsland', jupiter: 'giant', saturn: 'giant', uranus: 'giant', neptune: 'giant' } as const)[surface.kind];
    const thin = surface?.room ? Math.min(1, Math.max(0, Math.log10(hpa) / 4)) : 1; // 巨大惑星では、降りるほど風の音を大きくする
    this.sound.update(mood, {
      flying: true,
      thrust,
      speed: pace,
      charge,
      warp,
      entry: tr && AIR[tr.surface.kind] ? tr.cover : 0,
      air: surface ? AIR[surface.kind] * thin : 0,
      altitude,
      depth,
      near: surface ? surface.hear(this.free.pos) : {},
    });
  }

  // 今いる世界の目印。宇宙では天体とほかの惑星の方角、地球の近くでは降りられる場所。地表では見どころ
  private listMarks(surface: Surface | null): (Mark | null)[] {
    const eye = this.rig.camera.position;
    if (surface) {
      return surface.landmarks.map((landmark) => {
        const pos = landmark.pos.clone().sub(eye);
        surface.wrap(pos); // 同じ地形が繰り返す地表では、近い方を指す
        const far = pos.length();
        const close = surface.wide ? 0.35 * landmark.pos.distanceTo(landmark.from) : 0;
        if (far < Math.max(LANDMARK_NEAR, close)) return null;
        pos.add(eye);
        surface.drawn?.(landmark.pos, eye, pos);
        return { name: landmark.name, pos, dist: inKm(far), far, lift: surface.wide ? 26 : 0, pick: () => this.free.visit(landmark) };
      });
    }
    if (this.voyage) return [];
    const region = this.region!;
    // way の向きの、距離 far にある物が、手前の天体の裏に隠れているか
    const behind = (way: THREE.Vector3, far: number) => region.bodies.some(({ pos, radius }) => {
      const along = this.projV.copy(pos).sub(eye).dot(way);
      return along > 0 && along < far - radius && this.projV.addScaledVector(way, -along).length() < radius;
    });
    const bodies = region.bodies.map((body) => {
      const far = eye.distanceTo(body.pos);
      return (body.kind === this.near && far < TOOL_RANGE * body.view) || behind(body.pos.clone().sub(eye).divideScalar(far), far) ? null
        : { name: body.name, pos: body.pos, dist: distanceText((far - body.radius) * KM_PER_UNIT), far, pick: () => this.headTo(body) };
    });
    const others = region.others.map(({ kind, way, au }) => {
      return behind(way, Infinity) ? null : { name: BODIES[kind].name, pos: way.clone().multiplyScalar(5000).add(eye), dist: distanceText(au * AU_KM), far: 1e6 * (1 + au), lift: 20, pick: () => this.visit(kind) };
    });
    const posts = this.trail?.posts; // 見どころをめぐる間は、降りる場所に代えて、見どころを示す
    const kind = posts ? this.near : this.surfaceInRange()?.kind;
    if (!kind) return [...bodies, ...others];
    const { pos: centre, radius } = this.body(kind)!;
    return [...bodies, ...(posts ?? this.landingsHere().map((landing) => ({ name: landing.name, spot: landing.spot, no: undefined, pick: () => this.choose(landing) }))).map(({ name, spot, no, pick }) => {
      if (!spot) return null;
      const pos = new THREE.Vector3();
      let facing: number; // 真上から見ているほど大きい。0より小さければ、裏側
      if (kind === 'earth') {
        const up = this.globe.towards(spot.lat, spot.lon, new THREE.Vector3());
        pos.copy(up).multiplyScalar(radius).add(centre);
        facing = region.globe(kind)!.gone(spot) ? -1 : this.projV.copy(eye).sub(pos).dot(up) - 0.12 * radius;
      } else facing = region.globe(kind)!.find(spot, eye, pos) - 0.1;
      return facing < 0 ? null : { name, pos, dist: '', far: eye.distanceTo(pos), no, pick };
    }), ...others];
  }

  // 目印の名前と距離を、画面の上の位置に出す。重なるときは、遠い方を上へずらす。その先に欄があるときは、下へずらす
  private projectMarkers(surface: Surface | null): void {
    const cam = this.rig.camera;
    cam.getWorldDirection(this.camFwd);
    const target = this.free.approaching ?? (surface ? null : this.trail?.stop?.name ?? this.picks.get(this.surfaceInRange()?.kind as LandKind)?.name);
    const side = this.compact.matches ? Math.min(96, 0.26 * this.view.x) : -Infinity; // 小さな画面では、名前が端で切れないようにする
    this.marks = this.listMarks(surface);
    const shown: (Marker | null)[] = this.marks.map((mark) => {
      if (!mark || this.projV.copy(mark.pos).sub(cam.position).dot(this.camFwd) <= 0) return null;
      this.projV.copy(mark.pos).project(cam);
      const x = (this.projV.x * 0.5 + 0.5) * this.view.x;
      const y = (-this.projV.y * 0.5 + 0.5) * this.view.y - (mark.lift ?? 0);
      if (x < -MARKER_REACH || x > this.view.x + MARKER_REACH) return null;
      const selected = target === mark.name;
      if (mark.no && selected && (this.ruler.active || Math.hypot(x - this.view.x / 2, y - this.view.y / 2) < 0.2 * this.view.y)) return null; // いま見ている見どころを、その名前で隠さない
      const short = mark.no && !selected && side > 0; // 小さな画面では、ほかの見どころは、番号だけを出す
      const edge = short ? 14 : side;
      return { x: Math.min(Math.max(x, edge), this.view.x - edge), y, name: short ? '' : mark.name, dist: mark.dist, selected, no: mark.no };
    });
    const half = ({ name, dist }: Marker) => 6.5 * name.length + 3.4 * dist.length + 20;
    for (const { spot } of (!surface && this.tools.views.craft && this.seen?.sites) || []) { // 探査機の印を隠す目印は、印の下へずらす
      this.seen!.find(spot, cam.position, this.projV);
      this.projV.project(cam);
      const [x, y] = [(this.projV.x * 0.5 + 0.5) * this.view.x, (-this.projV.y * 0.5 + 0.5) * this.view.y];
      for (const mark of shown) if (mark && Math.abs(mark.x - x) < half(mark) && Math.abs(mark.y - y) < 23) mark.y = y + 25;
    }
    const floor = this.dashboard.getBoundingClientRect().top || this.view.y; // 計器盤の裏にある物は、隠す
    shown.forEach((mark, i) => { if (mark && mark.y > floor - 10) shown[i] = null; });
    const strips = document.querySelectorAll('#task, #trail'); // 実習と見どころの帯は、初めて使うときに作る
    const panels = [...this.sidePanels, ...strips].map((node) => node.getBoundingClientRect()).filter((box) => box.width > 0);
    const under = (mark: Marker) => panels.find((b) => mark.y > b.top - 14 && mark.y < b.bottom + 14 && mark.x + half(mark) > b.left && mark.x - half(mark) < b.right);
    shown.forEach((mark, i) => {
      const box = mark && under(mark);
      if (!box) return;
      const x = mark.x < box.left ? box.left - half(mark) - 4 : box.right + half(mark) + 4;
      // 指す物が、欄の裏にある。または、欄をよけると画面の外へ出る
      if (box.width > 0.5 * this.view.x || (mark.x > box.left && mark.x < box.right) || x < half(mark) || x > this.view.x - half(mark)) shown[i] = null;
      else mark.x = x;
    });
    const order = shown.map((_, i) => i).filter((i) => shown[i]).sort((a, b) => this.marks[a]!.far - this.marks[b]!.far);
    order.forEach((i, n) => {
      const mark = shown[i]!;
      const { y } = mark;
      const hit = () => order.slice(0, n).map((k) => shown[k]).find((o) => o && Math.abs(o.x - mark.x) < half(o) + half(mark) && Math.abs(o.y - mark.y) < MARKER_ROW - 1);
      const slide = (row: number) => { for (let o = hit(), tries = 0; o && tries < MARKER_TRIES; o = hit(), tries++) mark.y = o.y + row; };
      slide(-MARKER_ROW);
      if (!under(mark)) return;
      mark.y = y + 2 * (this.marks[i]!.lift ?? 0); // 指している物の、反対の側
      slide(MARKER_ROW);
      if (under(mark) || mark.y > floor - 10) shown[i] = null;
    });
    this.hud.setMarkers(shown);
  }

  // ツアーの機体の外の様子。火星の空気には、画面を覆う砂塵(hazeEnvelope)に合わせて出入りする
  private outsideTour(t: number): Outside {
    const { world } = segmentAt(t);
    const down = t < SURFACE_IN_T + 10 ? ramp(t, 84.5, 90) : 1 - ramp(t, 121, 128.5);
    if (down > 0) {
      const low = MARS_FLOOR + (world === 'C' ? this.tmpPos.y / 1000 : 0);
      return marsAir(low + (MARS_EDGE - low) * (1 - down) ** 2);
    }
    return hullAt(this.tmpPos, world === 'A' ? TOUR_HOME : TOUR_MARS, 1 + (MARS_AU - 1) * ramp(t, 56, 64));
  }

  private applyTour(dt: number): void {
    const t = this.tourTime;
    const phase = phaseAt(t);

    // 世界の切替(ワープの光/大気圏のヘイズに隠れて行う)
    const seg = segmentAt(t);

    // レール上の位置と注視点
    const rail = this.rails[seg.rail];
    const u = rail.uAt(t);
    rail.pointAt(u, this.tmpPos);
    rail.pointAt(Math.min(u + 0.015, 1), this.tmpAhead);
    if (this.tmpAhead.distanceToSquared(this.tmpPos) < 1e-6) {
      const tangent = rail.curve.getTangentAt(1);
      this.tmpAhead.copy(this.tmpPos).addScaledVector(tangent, 10);
    }
    this.tmpTarget.copy(this.tmpAhead);
    if (phase.bias === 'earth' || phase.bias === 'mars') {
      this.tmpBias.set(0, 0, 0);
      this.tmpTarget.lerp(this.tmpBias, phase.biasW);
    } else if (phase.bias === 'moon') {
      this.tmpBias.set(MOON_POS[0], MOON_POS[1], MOON_POS[2]);
      this.tmpTarget.lerp(this.tmpBias, phase.biasW);
    } else if (phase.bias === 'canyonExit') {
      this.tmpTarget.lerp(CANYON_LOOKBACK, phase.biasW);
    }

    // ワープ強度エンベロープ
    const charge = phase.id === 'charge' ? clamp01((t - phase.start) / (phase.end - phase.start)) : 0;
    const warpAmt = t >= 56 && t < 64 ? clamp01(Math.min((t - 56) / 0.9, (64 - t) / 0.9)) : 0;
    this.warp.setIntensity(warpAmt);
    this.dust.points.visible = this.quality === 'high' && warpAmt < 0.3 && seg.world !== 'C';
    this.dust.fade(1);

    // 大気圏突入/離脱の演出(FR-47)
    const haze = hazeEnvelope(t);
    const entryGlow = entryGlowEnvelope(t);
    this.hud.setHaze(haze);
    this.hud.setEntryGlow(entryGlow);

    // カメラ演出パラメータ(快適モードでは減衰: NFR-33)
    const comfortMul = this.comfort ? 0.4 : 1;
    const boardingKick = phase.id === 'boarding' ? clamp01(t / 6) * 3.5 : 0;
    const fovKick = (warpAmt * 20 + charge * 4 + boardingKick + entryGlow * 6) * comfortMul;
    const rumble =
      (charge * 0.14 + warpAmt * 0.28 + entryGlow * 0.3 + (seg.world === 'C' ? 0.05 : 0)) *
      (this.comfort ? 0.35 : 1);
    const swayAmp = this.comfort ? 0.25 : seg.world === 'C' ? 1.4 : 1;

    this.rig.apply(this.tmpPos, this.tmpTarget, dt, {
      swayAmp,
      rumble,
      fovKick,
      idleDrift: !this.started,
    });
    this.show(seg.world === 'A' ? this.worldA : seg.world === 'B' ? this.worldB : this.mars);

    // ワープ突入時に視点を正面へ戻す/出口の閃光
    const crossed = (mark: number) => this.prevTourTime < mark && t >= mark && t - this.prevTourTime < 0.5;
    if (crossed(56)) {
      this.rig.recenter();
      this.sound.play('jump');
    }
    if (crossed(FLASH_T)) {
      this.hud.flash();
      this.sound.play('arrive');
    }
    if (COUNT_T.some(crossed)) this.sound.play('count');
    const said = SUBTITLES.find((s) => crossed(s.t));
    if (said) this.sound.play(said.alert ? 'alert' : 'navi');

    // HUD
    this.hud.setPhase(phase.label);
    this.hud.setProgress(t / TOUR_LENGTH);
    this.hud.setRouteLeg(t < 34 ? 0 : t < WORLD_SWAP_T ? 1 : 2);

    let subtitle: string | null = null;
    if (this.started) {
      for (const s of SUBTITLES) {
        if (t >= s.t && t < s.t + s.dur) { subtitle = s.text; break; }
      }
    }
    this.hud.setSubtitle(subtitle);

    // 速度表示(レール上の実速度を平滑化した演出値)
    let gain = 0; // 速さの増え方
    if (this.prevRailPos && dt > 0) {
      const v = this.tmpPos.distanceTo(this.prevRailPos) / dt;
      if (v * dt < 50) {
        gain = v - this.speedSm;
        this.speedSm += gain * Math.min(1, dt * 3);
      }
    }
    this.prevRailPos = (this.prevRailPos ?? new THREE.Vector3()).copy(this.tmpPos);
    if (warpAmt > 0.05) {
      this.hud.setSpeed((warpAmt * 3.2).toFixed(1), 'c(光速比)', true);
    } else if (seg.world === 'C') {
      this.hud.setSpeed((this.speedSm * 9).toFixed(0), 'km/h(対地)', false);
    } else {
      this.hud.setSpeed((this.speedSm * 38).toFixed(1), 'km/s', false);
    }

    if (phase.id === 'charge') this.hud.setWarp(charge, 'CHARGE', 'charge');
    else if (warpAmt > 0) this.hud.setWarp(1, 'JUMP', 'warp');
    else if (phase.id === 'entry' || phase.id === 'ascent') this.hud.setWarp(0, 'ENTRY', 'charge');
    else if (seg.world === 'C') this.hud.setWarp(0, 'TERRAIN', 'cruise');
    else this.hud.setWarp(0, 'CRUISE', 'cruise');

    this.gauges.show(this.outsideTour(t), dt);

    // 終幕: フェード→終了画面
    const fadeStart = TOUR_LENGTH - 3;
    const fade = t > fadeStart ? clamp01((t - fadeStart) / 2.5) : 0;
    this.hud.setFade(fade);
    if (t >= TOUR_LENGTH && !this.ended && this.started) {
      this.ended = true;
      this.hud.setSubtitle(null);
      this.hud.showEnd(true);
      this.sound.play('finish');
    }

    const flying = this.started && !this.ended;
    const low = seg.world === 'C';
    this.sound.update(flying ? phase.mood : 'lobby', {
      flying,
      thrust: clamp01((phase.id === 'ascent' ? 0.7 : 0.25) + gain * 0.5),
      speed: clamp01(this.speedSm / 45),
      charge: flying ? charge : 0,
      warp: warpAmt,
      entry: Math.max(entryGlow, 0.6 * haze),
      air: low ? AIR.mars : 0,
      altitude: low ? this.tmpPos.y - this.mars.heightAt(this.tmpPos.x, this.tmpPos.z) : 0,
      depth: 0,
      near: {},
    });

    this.prevTourTime = t;
  }
}

// ---- 起動 ----------------------------------------------------------------
const canvas = document.getElementById('gl') as HTMLCanvasElement | null;
if (!canvas) throw new Error('canvas #gl not found');
try {
  new App(canvas).run();
} catch (err) {
  console.error(err);
  const msg = document.createElement('div');
  msg.className = 'webgl-error';
  msg.textContent = 'WebGLの初期化に失敗しました。ブラウザを最新版にするか、ハードウェアアクセラレーションを有効にしてお試しください。';
  document.body.appendChild(msg);
}
