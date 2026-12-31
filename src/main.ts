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
import { MapTools } from './ui/maptools';
import { PlaceLabels } from './ui/places';
import { hull, marsAir, MARS_AU, MARS_EDGE, MARS_FLOOR } from './atmosphere';
import type { Outside } from './atmosphere';
import { CARDS } from './cards';
import { Pace } from './pace';
import { Sound } from './audio/sound';
import type { MoodName } from './audio/score';
import { WarpEffect } from './effects/warp';
import { createStarShell, DustField } from './world/stars';
import { createNebulas, createSunSprite } from './world/nebula';
import { createEarth, spinFacing } from './world/globe';
import { createMars, createMoon } from './world/planets';
import { Region } from './world/region';
import type { Charted, Layer, Readout, Spot } from './world/charted';
import type { Planet, SharedUniforms } from './world/planets';
import { buildSurfaceRailPoints, canyonCenter, createMarsSurface } from './world/terrain';
import { createEarthSurface } from './world/earthsurface';
import { createMoonSurface } from './world/moonsurface';
import { SHORT_RANGE } from './world/surface';
import type { Detail, LandKind, Pose, Surface } from './world/surface';
import { createCity } from './world/city/city';
import { CITY_PLACES } from './world/city/places';
import { createSite } from './world/site/site';
import { SITE_PLACES } from './world/site/places';
import { FreeFlight, orbitSpawn } from './freeflight';
import type { Body, FlightTelemetry } from './freeflight';
import { Clock, distanceText, solarDay } from './sky/almanac';
import { AU_KM, BODIES, KM_PER_UNIT, LIGHT_SPEED } from './sky/bodies';
import type { BodyKind, PlanetKind } from './sky/bodies';
import { placeAt, placesOf } from './sky/names';
import type { Place } from './sky/names';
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
const SAMPLE = '見本の地形';
const SEA_SPOT = { name: '海', lat: 27.25, lon: 140.87 }; // 海へ降りる所。手本にした西之島の位置

// 降下できる距離(表面からの距離の半径比)。自動接近が止まる位置を含む広さにしてある
const DESCEND_RANGE = 4.7;
const PREPARE_RANGE = 2.6; // 街の地図を取り寄せ始める距離。降りる場所を選んだら、もっと遠くからでも始める
const PREPARE_SITE = 1.2;  // 惑星の地形では、近くから眺めるだけのことも多いので、もっと寄ってから
const HOVER_RANGE = 0.9;   // 惑星で降りる場所を選んだときに、見下ろす高さ(半径比)
const HOME_REACH = 700;    // 降りた所からこの距離までは、街そのものの解説を出す
const CARD_RANGE = 1.8;    // 宇宙で解説を出す距離。見渡すために止まる距離に対する倍率
const TOOL_RANGE = 2.2;    // 地図の道具と地名を出す距離。同じく倍率
const SPIN_TIME = 24;      // 自転を早送りするとき、1日(昼と夜)が過ぎる秒数
const WARP_IN = 0.9;       // ワープの始まりと、着く時刻(秒)。着いた先の地図が届くまでは、最大で WARP_WAIT まで待つ
const WARP_OUT = 3.2;
const WARP_WAIT = 12;
const SMALL_MAPS = Math.min(window.screen.width, window.screen.height) < 500; // スマホでは、惑星の地図を小さいほうで済ませる

// 外の空気の濃さ。音にだけ使う。同じ物の音が、火星では地球より約20dB(10分の1)小さく聞こえるが、
// そのままでは機内の音に埋もれるので、差を半分ほどに縮めてある
const AIR: Record<LandKind, number> = { earth: 1, moon: 0, mars: 0.35, mercury: 0, venus: 1 };

const LANDMARK_NEAR = 70; // 見どころにこれより近づいたら、名前を消す
const CARD_KEEP = 1.3;    // 解説を出したら、出した距離のこの倍率まで離れても、出したままにする
const SMALL_SCREEN = 500; // 短い辺がこれより短い画面(px)では、物の形を粗くしても見分けがつかない
const MARKER_REACH = 120; // 目印の幅の半分より少し長い(px)。画面の端からこれより外にある目印は出さない
const MARKER_ROW = 27;    // 重なった目印を、上へずらす幅(px)
const MARKER_TRIES = 8;
const SHELL = 4600;       // 星を置いてある、いちばん遠い所(world/stars.ts)

type Mode = 'tour' | 'free';

// フリーフライトの降下/離脱。画面を覆いきったところで宇宙と地表を差し替える
interface Transition {
  surface: Surface;
  down: boolean;
  cover: number; // 画面を覆う濃さ 0..1
  swapped: boolean;
  waited: number; // 覆いきってから、地表の用意ができるのを待った時間(秒)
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

const inKm = (metres: number) => (metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`);

// 画面に出す目印
interface Mark {
  name: string;
  pos: THREE.Vector3;
  dist: string;
  far: number; // 近い順に並べるための距離
  lift?: number; // 指す物を隠さないよう、上へずらす幅(px)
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
  private readonly card = new InfoCard();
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
  private readonly globe = createEarth(EARTH_RADIUS, this.shared); // 自由飛行の地球
  private readonly skybox = new THREE.Group();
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
  private marks: (Mark | null)[] = [];
  private readonly touchdown = new THREE.Vector3(); // 降りた直後にいた所
  private home = HOME_REACH; // そこからこの距離までは、降りた場所そのものの解説を出す
  private transition: Transition | null = null;
  private deep = false; // 深い海のBGMにしているか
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

  private comfort = false;
  private quality: 'high' | 'low' = 'high';
  private pace: Pace | null = new Pace(); // 解像度の自動調整
  private pixelRatio = 0;
  private readonly view = new THREE.Vector2(); // 画面の大きさ(CSSピクセル)

  private speedSm = 0;
  private prevRailPos: THREE.Vector3 | null = null;

  private readonly sidePanels = [...document.querySelectorAll<HTMLElement>('#toolbar, #card, #map, #map-tools, #readout, #landings, .fi-actions, .fi-keys, #stick, #thrusters')]; // 景色に重なる欄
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
    this.skybox.add(createStarShell(), this.nebulas, this.sunlight);
    this.skybox.scale.setScalar(2);
    this.scene.add(this.skybox);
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
    this.surfaces.push(...cities, ...sites.map(({ surface }) => surface));
    this.landings = [
      ...cities.map((surface) => ({ surface, name: surface.label, spot: surface.place })),
      { surface: this.sea, name: SEA_SPOT.name, spot: SEA_SPOT },
      ...sites,
      { surface: this.moon, name: SAMPLE },
      { surface: this.mars, name: SAMPLE },
    ];
    for (const landing of [...this.landings].reverse()) this.picks.set(landing.surface.kind, landing); // はじめは、それぞれの最初の場所
    this.globe.spin.angle = spinFacing(this.landing('earth').spot!.lon, SUN_AZIMUTH);

    this.scene.add(this.worldA, this.worldB, this.freeWorld, ...this.surfaces.map((s) => s.group));

    this.hud = new Hud({
      onStart: () => this.beginTour(),
      onFree: () => this.beginFree(),
      onReplay: () => this.replayTour(),
      onReturnMenu: () => this.returnToMenu(),
      onComfortChange: (v) => { this.comfort = v; },
      onMarker: (i) => this.marks[i]?.pick(),
      onLanding: (i) => this.choose(this.landingsHere()[i]),
      onPrompt: () => this.changeWorld(),
      onGiveUp: () => this.giveUp(),
      onPause: () => this.togglePause(),
      onQuality: () => this.toggleQuality(),
      onChart: () => this.chart.show(true, this.region?.kind ?? null),
      onPlanet: (kind) => this.visit(kind),
    });
    this.controls = new Controls(canvas, {
      onLook: (dx, dy) => (this.mode === 'free' ? this.free : this.rig).addLook(dx, dy),
      onDoubleTap: () => { if (this.mode === 'tour') this.rig.recenter(); },
      onStick: (x, y) => this.free.setStick(x, y),
      onHold: (code, down) => this.free.setKey(code, down),
    });
    this.chart = new Chart(this.clock, {
      onVisit: (kind) => this.visit(kind),
      onShow: () => this.letGo(),
    });
    this.tools = new MapTools({
      onLayer: (layer) => this.seen?.setLayer(layer),
      onFind: (place) => this.goTo(place),
    });
    this.bindKeys();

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
      chart: (open: boolean) => this.chart.show(open, this.region?.kind ?? null),
      layer: (layer: Layer) => this.seen?.setLayer(layer),
      view: (name: keyof MapTools['views'], on: boolean) => { if (this.tools.views[name] !== on) this.tools.flip(name); },
      over: (name: string) => { const place = this.places.find((p) => p.name === name); if (place) this.goTo(place); return !!place; },
      aim: () => this.aimed(),
      layers: () => this.seen?.layers,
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
    };
  }

  run(): void {
    let last = performance.now();
    this.renderer.setAnimationLoop((now) => {
      const elapsed = Math.max(0, now - last) / 1000;
      last = now;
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
    this.enter(new Region(kind === 'moon' ? 'earth' : kind, LIGHT_DIR, this.globe, SMALL_MAPS));
    if (kind === 'earth') this.free.reset({ pos: new THREE.Vector3(70, 60, 235), look: new THREE.Vector3() }, null); // 地球を見渡す位置から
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
    region.update(0, this.free.pos, this.halfView, this.rig.camera.aspect, this.tools.views);
    this.watch(null);
  }

  // 天体を見渡す所に、近づきながら現れる
  private arrive(kind: BodyKind): void {
    const { pos, view } = this.body(kind)!;
    const out = this.region!.approach(kind);
    this.free.reset({ pos: out.multiplyScalar(1.5 * view).add(pos), look: pos }, null, 0.39 * view);
  }

  private body(kind: BodyKind): Body | undefined {
    return this.region?.body(kind);
  }

  private get halfView(): number {
    return THREE.MathUtils.degToRad(31); // ふだんの視野の半分
  }

  // 天体へ向かう。同じ宇宙にあれば飛んで行き、ほかの惑星へはワープする
  private visit(kind: BodyKind): void {
    if (this.mode !== 'free') {
      this.hud.showStart(false);
      this.beginFree(kind);
      return;
    }
    if (this.voyage || this.transition || !this.region) return;
    const near = this.body(kind);
    if (near) {
      if (this.free.surface) this.tryAscend();
      else this.free.requestApproach(near);
      return;
    }
    const planet: PlanetKind = kind === 'moon' ? 'earth' : kind;
    const { way, au } = this.region.others.find((other) => other.kind === planet)!;
    const region = new Region(planet, LIGHT_DIR, this.globe, SMALL_MAPS);
    region.request(false);
    this.voyage = { kind, region, au, way: way.clone(), time: 0, arrived: null };
    this.letGo();
    if (this.free.surface) this.free.climb();
    else this.free.headFor(BODIES[kind].name, way);
    this.sound.play('count');
  }

  // ワープを進める。戻り値は、始まる前のため具合と、ワープの濃さ
  private stepVoyage(dt: number): { charge: number; warp: number } {
    const trip = this.voyage;
    if (!trip) return { charge: 0, warp: 0 };
    const before = trip.time;
    trip.time += dt;
    if (before < WARP_IN && trip.time >= WARP_IN) this.sound.play('jump');
    if (trip.arrived === null && trip.time > WARP_OUT && (trip.region.ready || trip.time > WARP_WAIT)) {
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
    this.labels.use(null, []);
    if (!chart) return;
    chart.request(true);
    placesOf(chart.kind).then((places) => {
      if (this.seen !== chart) return;
      this.places = places;
      this.labels.use(chart, places);
    }, (error) => console.warn('地名を読み込めませんでした', error));
  }

  // 名前で選んだ地形へ向かう。地表にいて、遠すぎるときは、宇宙へ出てから向かう
  private goTo(place: Place): void {
    const { surface } = this.free;
    if (!this.seen || this.transition || this.voyage) return;
    if (!surface) {
      this.flyOver(this.seen.kind, place.title, place, (1.6 * place.size) / KM_PER_UNIT);
      return;
    }
    const sight = surface.overlook?.(place, place.size, this.free.pos);
    if (sight) this.free.visit({ ...sight, name: place.title });
    else {
      this.errand = place;
      this.tryAscend();
    }
  }

  // 天体の、その地点の真上へ飛ぶ。大きな地形ほど、離れて見下ろす。夜の側なら、照らして見せる
  private flyOver(kind: BodyKind, name: string, spot: Spot, far: number): void {
    const body = this.body(kind)!;
    const pose = this.over(kind, spot, Math.min(1.9 * body.radius, Math.max(0.17 * body.radius, far)));
    if (pose.look.clone().sub(body.pos).normalize().dot(this.region!.sun) < 0.12 && !this.tools.views.plain) this.tools.flip('plain');
    this.free.hover(name, pose);
  }

  // 地点の真上の、地面から far の所。真下を向くと機首の向きが定まらないので、少し南から見下ろす
  private over(kind: BodyKind, { lat, lon }: Spot, far: number): Pose {
    const { pos, radius } = this.body(kind)!;
    const globe = this.region!.globe(kind)!;
    const turn = globe.group.quaternion;
    const up = globe.place(lat, lon, new THREE.Vector3()).applyQuaternion(turn);
    const at = up.clone().multiplyScalar(radius).add(pos); // 遠くの天体は近くに縮めて描くので、描いた位置からは求められない
    up.normalize();
    const side = new THREE.Vector3(0, -1, 0).applyQuaternion(turn);
    side.addScaledVector(up, -side.dot(up)).normalize();
    return { pos: at.clone().addScaledVector(up, far).addScaledVector(side, 0.25 * far), look: at };
  }

  // 照準の先の地点
  private aimed(): Readout | null {
    const { camera } = this.rig;
    return this.seen?.aim(camera.position, camera.getWorldDirection(this.camFwd)) ?? null;
  }

  // 惑星のまわりを、日時に合わせて動かす
  private stepRegion(dt: number, body: Body): void {
    const region = this.region!;
    const { views } = this.tools;
    // 自転の早送りでは、太陽を止めて見るので、1日(昼と夜)がちょうど SPIN_TIME 秒で過ぎる
    if (!this.chart.open) this.clock.rate = views.spin && body.kind !== 'earth' ? solarDay(body.kind) * 3600 / SPIN_TIME : 1;
    region.move(this.clock.date, (kind, by) => {
      if (kind === body.kind) this.free.carry(by);
    });
    const { camera } = this.rig;
    region.update(dt, this.free.pos, this.halfView, camera.aspect, views);
    const { surface } = this.free;
    const close = !this.voyage && this.free.pos.distanceTo(body.pos) < TOOL_RANGE * body.view;
    this.watch(surface ? surface.chart ?? null : close ? region.globe(body.kind)! : null);
    if (surface?.chart) surface.chart.grid = views.grid;
    this.tools.use(this.seen, this.places);
    this.labels.update(dt, camera, this.view, views.names && !this.chart.open);
    const at = this.aimed();
    const perKm = at ? this.view.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * at.at.distanceTo(camera.position) * this.seen!.unit) : 1;
    this.tools.read(at, at && placeAt(this.places, at, BODIES[body.kind].mean, surface ? 0.03 : 4), perKm);
  }

  private returnToMenu(): void {
    for (const surface of this.surfaces) surface.close?.();
    this.voyage?.region.close();
    this.voyage = null;
    this.watch(null);
    this.region?.close();
    this.region = null;
    this.free.widen = 0;
    this.chosen = null;
    this.errand = null;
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
    const [near, far] = surface?.range ?? SHORT_RANGE;
    if (camera.near !== near || camera.far !== far) {
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    surface?.follow(camera, this.mode === 'tour', this.detail);
    this.skybox.scale.setScalar(surface?.wide ? (0.95 * far) / SHELL : 2); // 星は、いちばん遠い山より奥に置く

    // 空気のない地表では、星空をそのまま使い、太陽の位置だけを地形の影の向きに合わせる
    const region = this.mode === 'free' ? this.region : null;
    const sun = surface ? surface.sunDir : region?.sun ?? LIGHT_DIR;
    this.skybox.visible = sun !== null;
    if (sun) this.skybox.quaternion.setFromUnitVectors(LIGHT_DIR, sun);
    this.sunlight.scale.setScalar(1500 * THREE.MathUtils.clamp(1 / (surface && !surface.wide ? 1 : region?.au ?? 1), 0.12, 1.8)); // 遠い惑星ほど、太陽は小さく見える
    this.nebulas.visible = !surface;
    this.skybox.position.copy(this.rig.camera.position);
  }

  // 降りられる距離にある天体の地表
  private surfaceInRange(): Surface | null {
    const body = this.region?.bodies.find(({ pos, radius }) => this.free.pos.distanceTo(pos) < radius * (1 + DESCEND_RANGE));
    return (body && this.surfaceOf(body.kind)) ?? null;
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
    this.pick(landing);
    const { surface: { kind }, name, spot } = landing;
    if (kind === 'earth') this.free.hover(name, this.above(landing));
    else if (spot) this.flyOver(kind, name, spot, HOVER_RANGE * this.body(kind)!.radius);
  }

  // いる天体のほかの、降りる場所のデータを手放す
  private tidy(here: BodyKind | null): void {
    for (const [kind, { surface }] of this.picks) if (kind !== here) surface.close?.();
  }

  // 地球で降りる場所の上空。地球が回り終えたときの位置
  private above({ spot }: Landing): Pose {
    return orbitSpawn(this.body('earth')!, new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - spot!.lat), Math.PI / 2 - SUN_AZIMUTH));
  }

  private turnGlobe(dt: number): void {
    const { spin } = this.globe;
    const left = spinFacing(this.landing('earth').spot!.lon, SUN_AZIMUTH) - spin.angle;
    spin.angle += (left - 2 * Math.PI * Math.round(left / (2 * Math.PI))) * (1 - Math.exp(-2.4 * dt));
  }

  // 宇宙→地表
  private tryDescend(): void {
    if (this.mode !== 'free' || this.free.surface || this.transition || this.voyage) return;
    const surface = this.surfaceInRange();
    if (!surface) return;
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
    if (this.free.surface) this.tryAscend();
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
          const { surface } = tr;
          const start = surface.spawn();
          const high = start.pos.y - surface.heightAt(start.pos.x, start.pos.z);
          this.free.reset(start, surface, surface.wide ? 0.1 * high : surface.cruise ? 60 : 140);
          this.touchdown.copy(start.pos);
          this.home = Math.max(HOME_REACH, surface.wide ? 3 * high : 0);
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
    this.free.reset(pose, null, -(spot && kind !== 'earth' ? 0.3 : 1) * body.radius);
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
      if (this.chart.open) {
        if (e.code === 'Escape' || e.code === 'KeyN') this.chart.show(false);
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
        if (e.code === 'KeyN') { if (!e.repeat) this.chart.show(true, this.region!.kind); return; }
        if (e.code === 'KeyL') { if (!e.repeat) this.tools.next(); return; }
        const view = ({ KeyK: 'names', KeyX: 'grid', KeyZ: 'plain' } as const)[e.code as 'KeyK'];
        if (view) { if (!e.repeat && this.seen?.views.includes(view)) this.tools.flip(view); return; }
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
    this.dust.points.visible = this.quality === 'high' && !surface;
    this.dust.fade(THREE.MathUtils.smoothstep(tele.speed, 60, 400));

    // 降下/上昇の操作ガイド(FR-22)
    let prompt: string | null = null;
    if (surface) {
      prompt = '上昇して軌道へ';
      // 高く昇りすぎたときや、描ける範囲の果てまで来たときは、自動で離脱
      if (tele.altitude > surface.ceiling || surface.strayed?.(this.free.pos)) this.tryAscend();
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
    }
    const here = this.transition || this.voyage || surface ? [] : this.landingsHere();
    this.hud.setLandings(here.length > 0 ? here.map(({ name }) => name) : null, here.findIndex((landing) => landing === this.picks.get(landing.surface.kind)));

    // HUDテレメトリ
    const diving = tele.depth > 0;
    this.hud.setPhase(surface ? `${surface.label} ${diving ? '潜航中' : '飛行中'}` : '自由飛行');
    const trip = this.voyage?.arrived === null ? this.voyage : null;
    const speed = tele.speed * KM_PER_UNIT; // 宇宙での速さ(km/s)
    this.hud.setFreeHud({
      speedText: trip && warp > 0 ? Math.round((trip.au * AU_KM) / LIGHT_SPEED / (WARP_OUT - WARP_IN)).toLocaleString('ja-JP')
        : surface ? (tele.speed < 1000 ? `${Math.round(tele.speed * 3.6)}` : (tele.speed / 1000).toFixed(1)) : speed < 10000 ? Math.round(speed).toLocaleString('ja-JP') : (speed / 10000).toFixed(1),
      speedUnit: trip && warp > 0 ? 'c(光速比)' : diving ? 'km/h' : surface ? (tele.speed < 1000 ? 'km/h(対地)' : 'km/s(対地)') : speed < 10000 ? 'km/s' : '万km/s',
      targetName: trip ? `${BODIES[trip.kind].name}へワープ` : surface ? surface.label : tele.body.name,
      targetDist: trip ? distanceText(trip.au * AU_KM)
        : diving ? `水深 ${Math.round(tele.depth)} m`
        : surface ? `${surface.sea ? '高度' : '対地高度'} ${tele.altitude < 10000 ? `${Math.round(tele.altitude)} m` : inKm(tele.altitude)}`
        : `${tele.bodyDist < tele.body.radius * 60 ? '高度' : '距離'} ${distanceText(tele.bodyDist * KM_PER_UNIT)}`,
      boosting: tele.boosting,
      approaching: trip ? null : tele.approaching,
      prompt: this.transition || this.voyage ? null : prompt,
    });
    if (trip) this.hud.setWarp(warp > 0 ? 1 : charge, warp > 0 ? 'JUMP' : 'CHARGE', warp > 0 ? 'warp' : 'charge');
    else {
      this.hud.setStatusText(
        tele.approaching ? 'AUTO' : tele.boosting ? 'BOOST' : diving ? 'DIVE' : surface ? 'TERRAIN' : 'FREE',
        !surface && speed > 0.01 * LIGHT_SPEED ? `光速の${Math.round((100 * speed) / LIGHT_SPEED)}%` : '',
      );
    }
    this.hud.setPlanet((trip?.region ?? region).kind);

    this.projectMarkers(surface);
    if (this.card.show(this.transition || trip ? null : this.placeNearby(surface))) this.sound.play('navi');
    const { pos } = this.free;
    const outside = surface ? surface.sense(pos) : hullAt(pos, region.bodies, region.au, region.sun);
    this.gauges.show(outside, dt);
    this.card.feel(outside, diving ? tele.depth : outside.km ?? pos.y / 1000);
    this.soundFree(tele, surface, charge, warp);
  }

  // 解説を出す場所。宇宙では見渡せる距離にある天体、地表では、見渡せる所まで近づいた見どころ
  private placeNearby(surface: Surface | null): string | null {
    if (!surface) return this.region!.bodies.find(({ pos, view }) => this.free.pos.distanceTo(pos) < CARD_RANGE * view)?.name ?? null;
    const { pos: eye, approaching: bound } = this.free; // 自動操縦の途中で通り過ぎるだけの場所は、出さない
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
    for (const { name, pos, from } of surface.landmarks) {
      if ((bound !== null && bound !== name) || !(name in CARDS)) continue;
      const reach = Math.max(LANDMARK_NEAR, 1.15 * pos.distanceTo(from)) * (name === this.place ? CARD_KEEP : 1);
      const share = Math.min(apart(pos), 2 * apart(from)) / reach; // 見渡せる所に着いたら、ほかの見どころのほうが近くても、そこから見渡す物の解説を出す
      if (share < nearest) [place, nearest] = [name, share];
    }
    return this.place = place;
  }

  private soundFree({ pace, thrust, altitude, depth }: FlightTelemetry, surface: Surface | null, charge: number, warp: number): void {
    const { transition: tr } = this;
    // 海面の近くを上下しても、曲が何度も替わらないようにする
    this.deep = depth > (this.deep ? 50 : 90);
    const mood: MoodName = !surface ? 'space' : this.deep ? 'deep'
      : ({ earth: surface.sea ? 'sea' : 'city', moon: 'moonland', mars: 'marsland', mercury: 'moonland', venus: 'marsland' } as const)[surface.kind];
    this.sound.update(mood, {
      flying: true,
      thrust,
      speed: pace,
      charge,
      warp,
      entry: tr && AIR[tr.surface.kind] ? tr.cover : 0,
      air: surface ? AIR[surface.kind] : 0,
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
    const bodies = region.bodies.map((body) => {
      const far = eye.distanceTo(body.pos);
      return far < TOOL_RANGE * body.view ? null
        : { name: body.name, pos: body.pos, dist: distanceText((far - body.radius) * KM_PER_UNIT), far, pick: () => this.free.requestApproach(body) };
    });
    const others = region.others.map(({ kind, way, au }) => {
      const hidden = region.bodies.some(({ pos, radius }) => {
        const along = this.projV.copy(pos).sub(eye).dot(way);
        return along > 0 && this.projV.addScaledVector(way, -along).length() < radius;
      });
      return hidden ? null : { name: BODIES[kind].name, pos: way.clone().multiplyScalar(5000).add(eye), dist: distanceText(au * AU_KM), far: 1e6 * (1 + au), lift: 20, pick: () => this.visit(kind) };
    });
    const kind = this.surfaceInRange()?.kind;
    if (!kind) return [...bodies, ...others];
    const { pos: centre, radius } = this.body(kind)!;
    return [...bodies, ...this.landingsHere().map((landing) => {
      const { spot } = landing;
      if (!spot) return null;
      const pos = new THREE.Vector3();
      let facing: number; // 真上から見ているほど大きい。0より小さければ、裏側
      if (kind === 'earth') {
        const up = this.globe.towards(spot.lat, spot.lon, new THREE.Vector3());
        pos.copy(up).multiplyScalar(radius).add(centre);
        facing = this.projV.copy(eye).sub(pos).dot(up) - 0.12 * radius;
      } else facing = region.globe(kind)!.find(spot, eye, pos) - 0.1;
      return facing < 0 ? null : { name: landing.name, pos, dist: '', far: eye.distanceTo(pos), pick: () => this.choose(landing) };
    }), ...others];
  }

  // 目印の名前と距離を、画面の上の位置に出す。重なるときは、遠い方を上へずらす
  private projectMarkers(surface: Surface | null): void {
    const cam = this.rig.camera;
    cam.getWorldDirection(this.camFwd);
    const target = this.free.approaching ?? (surface ? null : this.picks.get(this.surfaceInRange()?.kind as LandKind)?.name);
    const side = this.compact.matches ? Math.min(96, 0.26 * this.view.x) : -Infinity; // 小さな画面では、名前が端で切れないようにする
    this.marks = this.listMarks(surface);
    const shown: (Marker | null)[] = this.marks.map((mark) => {
      if (!mark || this.projV.copy(mark.pos).sub(cam.position).dot(this.camFwd) <= 0) return null;
      this.projV.copy(mark.pos).project(cam);
      const x = (this.projV.x * 0.5 + 0.5) * this.view.x;
      const y = (-this.projV.y * 0.5 + 0.5) * this.view.y - (mark.lift ?? 0);
      if (x < -MARKER_REACH || x > this.view.x + MARKER_REACH) return null;
      return { x: Math.min(Math.max(x, side), this.view.x - side), y, name: mark.name, dist: mark.dist, selected: target === mark.name };
    });
    const floor = this.dashboard.getBoundingClientRect().top || this.view.y; // 計器盤の裏にある物は、隠す
    shown.forEach((mark, i) => { if (mark && mark.y > floor - 10) shown[i] = null; });
    const half = ({ name, dist }: Marker) => 6.5 * name.length + 3.4 * dist.length + 20;
    const panels = this.sidePanels.map((node) => node.getBoundingClientRect()).filter((box) => box.width > 0);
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
      const hit = () => order.slice(0, n).map((k) => shown[k]).find((o) => o && Math.abs(o.x - mark.x) < half(o) + half(mark) && Math.abs(o.y - mark.y) < MARKER_ROW - 1);
      for (let o = hit(), tries = 0; o && tries < MARKER_TRIES; o = hit(), tries++) mark.y = o.y - MARKER_ROW;
      if (under(mark)) shown[i] = null; // よけた先に、欄がある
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
