import * as THREE from 'three';
import type { BodyKind, PlanetKind } from '../sky/bodies';
import { PLANETS } from '../sky/bodies';
import { whereIs } from '../sky/almanac';
import { magnitudeOf } from '../sky/magnitude';
import { equatorial, moonAt, planetAt, poleAt } from '../sky/orbits';
import { loadSky } from '../sky/stars';
import type { Constellation, Sky } from '../sky/stars';

// ============================================================
// 実際の星空(FR-77)。星・天の川・ほかの惑星・星座の線を、黄道の座標で作った1つの球に描く。
// いる場所での空の向きは、球ごと回して合わせる
//  - 星の大きさと明るさは、等級に合わせて変える。実際の差(6等で約250倍)は画面に出せないので、縮めてある
//  - 天の川は、星の数と塵の分布から計算された明るさの図(tools/sky/sky.py)
// ============================================================

const SHELL = 9200;     // 星までの距離。いちばん遠い天体より奥
const FADE = 1.2;       // 読み込んだ星が現れるまでの秒数
const RETRY = 5000;
const LINE = 1.3;       // 線の太さ(px)
const AGAIN = 600e3;    // 惑星の位置を計算し直す間隔(ミリ秒。画面の中の時刻で)
const STEADY = 30 * 86400e3; // 天の赤道を引き直す間隔
const ROUND = 180;      // 円を描くときの区切りの数
export const RING = 0.014; // 天の北極と南極を囲む、小さな円の半径(ラジアン)
const GALAXY: [pole: number, north: number, turn: number] = [192.85948, 27.12825, 122.93192]; // 銀河の北極の赤経・赤緯と、天の北極の銀経(度)
const BAND = 30;        // 天の川の図がある銀緯(度)

const { clamp, degToRad } = THREE.MathUtils;

const COLORS: Record<PlanetKind, string> = {
  mercury: '#d8cfc4', venus: '#fff6d8', earth: '#bfe0ff', mars: '#ffb08a', jupiter: '#ffeed2', saturn: '#f7e6b0', uranus: '#bdeef0', neptune: '#a9c4ff',
};

// 星の色。B−V の値ごとの、見た目の色(白っぽくしてある)
const TINTS: readonly (readonly [number, number, number, number])[] = [
  [-0.35, 0.66, 0.77, 1], [0, 0.82, 0.88, 1], [0.35, 0.97, 0.97, 1], [0.65, 1, 0.96, 0.88], [1, 1, 0.88, 0.72], [1.5, 1, 0.77, 0.55], [2, 1, 0.66, 0.42],
];

function tintOf(value: number): readonly number[] {
  const above = TINTS.findIndex(([at]) => at > value);
  const i = above < 0 ? TINTS.length - 1 : Math.max(1, above);
  const [a, b] = [TINTS[i - 1], TINTS[i]];
  const share = clamp((value - a[0]) / (b[0] - a[0]), 0, 1);
  return [1, 2, 3].map((n) => THREE.MathUtils.lerp(a[n], b[n], share));
}

// 等級から、光の点の直径(px)と濃さを決める。数字は、画面で見て決めた
function glow(magnitude: number): [size: number, light: number] {
  const over = Math.max(0, 6.5 - magnitude);
  return [4.4 + 0.34 * over ** 1.85, clamp(0.16 * 1.5 ** over, 0.16, 1)];
}

const DOT_VERT = /* glsl */ `
attribute vec3 color;
attribute float size;
uniform float uRatio;
uniform float uShow;
varying vec3 vColor;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * uRatio;
  vColor = color * uShow;
}
`;
const DOT_FRAG = /* glsl */ `
varying vec3 vColor;
void main() {
  vec2 at = 2.0 * gl_PointCoord - 1.0;
  float r = dot(at, at);
  if (r > 1.0) discard;
  float core = exp(-9.0 * r);
  float halo = 0.10 * (1.0 - r) * (1.0 - r);
  gl_FragColor = vec4(vColor * (core + halo) + vec3(0.5) * core * core * max(max(vColor.r, vColor.g), vColor.b), 1.0); // まん中ほど白い
}
`;

const BAND_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uShow;
varying vec2 vUv;
void main() {
  float light = texture2D(uMap, vUv).r;
  gl_FragColor = vec4(mix(vec3(0.30, 0.36, 0.50), vec3(0.62, 0.55, 0.47), light) * pow(light, 1.35) * 0.62 * uShow, 1.0);
}
`;

// 球の上の線。どこから見ても同じ太さになるよう、両わきへ広げた帯で描く
const LINE_VERT = /* glsl */ `
attribute vec3 side;
uniform float uWide;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position + side * uWide, 1.0);
}
`;

type Segment = readonly [THREE.Vector3, THREE.Vector3];

class Lines {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor(color: string, opacity: number, private readonly thick: number, private readonly wide: { value: number }) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
      uniforms: { uWide: { value: 0 }, uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity } },
      vertexShader: LINE_VERT,
      fragmentShader: 'uniform vec3 uColor; uniform float uOpacity; void main() { gl_FragColor = vec4(uColor, uOpacity); }',
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -9;
    this.mesh.onBeforeRender = () => { this.mesh.material.uniforms.uWide.value = this.wide.value * this.thick; };
  }

  set(segments: readonly Segment[]): void {
    const count = segments.length;
    const [position, side, index] = [new Float32Array(12 * count), new Float32Array(12 * count), new Uint16Array(6 * count)];
    const n = new THREE.Vector3();
    segments.forEach(([a, b], i) => {
      n.crossVectors(a, b).normalize();
      [a, a, b, b].forEach((at, k) => {
        at.toArray(position, 12 * i + 3 * k);
        (k % 2 ? n.clone().negate() : n).toArray(side, 12 * i + 3 * k);
      });
      index.set([0, 1, 2, 2, 1, 3].map((k) => 4 * i + k), 6 * i);
    });
    const { geometry } = this.mesh;
    geometry.dispose();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('side', new THREE.BufferAttribute(side, 3));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
  }
}

// pole から away(ラジアン)離れた円。省くと、北極が pole の大円
function circle(pole: THREE.Vector3, away = Math.PI / 2): Segment[] {
  const from = new THREE.Vector3(Math.abs(pole.x) < 0.9 ? 1 : 0, 1, 0).cross(pole).normalize().multiplyScalar(Math.sin(away)).addScaledVector(pole, Math.cos(away));
  const points = Array.from({ length: ROUND + 1 }, (_, i) => from.clone().applyAxisAngle(pole, (2 * Math.PI * i) / ROUND));
  return points.slice(1).map((point, i) => [points[i], point]);
}

export interface Wanderer { // 空に見える、ほかの惑星
  kind: PlanetKind;
  way: THREE.Vector3; // 黄道の座標
  au: number;         // 距離(天文単位)
  magnitude: number;
}

export class Heavens {
  readonly group = new THREE.Group();
  sky: Sky | null = null;
  wanderers: Wanderer[] = [];
  readonly pole = new THREE.Vector3(0, 0, 1); // いる天体の、天の北極
  readonly sunward = new THREE.Vector3(1, 0, 0);
  readonly earthward = new THREE.Vector3(1, 0, 0); // 月から見た、地球の向き
  home: BodyKind = 'earth'; // どの天体から見た空か
  private asked = false;
  private date = NaN;
  private ruled = NaN; // 天の赤道を引いた日時
  private lit: Constellation | null = null;
  private stars: THREE.Points | null = null;
  private readonly show = { value: 0 };
  private readonly ratio = { value: 1 };
  private readonly wide = { value: 0 };
  private readonly planets: THREE.Points;
  private readonly figures = new Lines('#7fb0e6', 0.34, 1, this.wide);
  private readonly figure = new Lines('#a8d4ff', 0.9, 1.25, this.wide); // 照準の先の星座
  private readonly border = new Lines('#d8b46a', 0.5, 0.8, this.wide);
  private readonly ecliptic = new Lines('#ffcf70', 0.55, 1, this.wide);
  private readonly equator = new Lines('#7fe0c8', 0.5, 1, this.wide);

  constructor() {
    const shape = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['size', 1], ['color', 3]] as const) shape.setAttribute(name, new THREE.BufferAttribute(new Float32Array(size * PLANETS.length), size));
    this.planets = this.dots(shape);
    this.ecliptic.set(circle(new THREE.Vector3(0, 0, 1)));
    this.group.visible = false;
    this.group.add(this.planets, ...[this.figures, this.border, this.figure, this.ecliptic, this.equator].map(({ mesh }) => mesh));
    for (const { mesh } of [this.figures, this.border, this.figure, this.ecliptic, this.equator]) mesh.visible = false;
  }

  private dots(geometry: THREE.BufferGeometry): THREE.Points {
    const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
      uniforms: { uRatio: this.ratio, uShow: this.show }, vertexShader: DOT_VERT, fragmentShader: DOT_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    points.frustumCulled = false;
    points.renderOrder = -10;
    points.onBeforeRender = (renderer) => { this.ratio.value = renderer.getPixelRatio(); };
    return points;
  }

  // 星のデータを取り寄せる。届かなければ、くり返す
  request(): void {
    if (this.asked) return;
    this.asked = true;
    loadSky().then((sky) => {
      this.sky = sky;
      const shape = new THREE.BufferGeometry();
      const looks = sky.stars.map(({ magnitude, fickle }) => glow(fickle ? 6 : magnitude)); // ふだんは見えない変光星は、うすく描く
      shape.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(sky.stars.flatMap(({ way }) => way.toArray())), 3));
      shape.setAttribute('size', new THREE.BufferAttribute(Float32Array.from(looks.map(([size]) => size)), 1));
      shape.setAttribute('color', new THREE.BufferAttribute(Float32Array.from(sky.stars.flatMap(({ tint }, i) => tintOf(tint ?? 0.3).map((c) => c * looks[i][1]))), 3));
      this.stars = this.dots(shape);
      this.figures.set(sky.constellations.flatMap(({ chains }) => chains.flatMap((chain) => chain.slice(1).map((star, i): Segment => [chain[i].way, star.way]))));
      this.group.add(this.stars, this.milkyWay());
    }, (error) => {
      console.warn('星のデータを読み込めませんでした', error);
      window.setTimeout(() => { this.asked = false; this.request(); }, RETRY);
    });
  }

  // 銀河の面にそった帯に、明るさの図を貼る
  private milkyWay(): THREE.Mesh {
    const [across, along] = [12, 96];
    const [pole, north, turn] = GALAXY.map(degToRad);
    const [position, uv, index]: [number[], number[], number[]] = [[], [], []];
    const at = new THREE.Vector3();
    for (let j = 0; j <= across; j++) {
      for (let i = 0; i <= along; i++) {
        const [b, l] = [degToRad(BAND - (2 * BAND * j) / across), (2 * Math.PI * i) / along];
        const dec = Math.asin(Math.sin(b) * Math.sin(north) + Math.cos(b) * Math.cos(north) * Math.cos(turn - l));
        const ra = pole + Math.atan2(Math.cos(b) * Math.sin(turn - l), Math.sin(b) * Math.cos(north) - Math.cos(b) * Math.sin(north) * Math.cos(turn - l));
        position.push(...equatorial(ra, dec, at).toArray());
        uv.push(i / along, j / across);
        if (i < along && j < across) {
          const k = j * (along + 1) + i;
          index.push(k, k + 1, k + along + 1, k + along + 1, k + 1, k + along + 2);
        }
      }
    }
    const shape = new THREE.BufferGeometry();
    shape.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    shape.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    shape.setIndex(index);
    const map = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}sky/milkyway.webp`);
    map.flipY = false;
    map.wrapS = THREE.RepeatWrapping;
    map.generateMipmaps = false;
    map.minFilter = THREE.LinearFilter;
    const mesh = new THREE.Mesh(shape, new THREE.ShaderMaterial({
      uniforms: { uMap: { value: map }, uShow: this.show },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: BAND_FRAG,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    }));
    mesh.frustumCulled = false;
    mesh.renderOrder = -11;
    return mesh;
  }

  // どの天体から、いつ見た空か
  see(kind: BodyKind, date: number): void {
    if (kind === this.home && Math.abs(date - this.date) < AGAIN) return;
    const ruled = kind === this.home && Math.abs(date - this.ruled) < STEADY;
    [this.home, this.date] = [kind, date];
    const eye = whereIs(kind, date);
    this.sunward.copy(eye).negate().normalize();
    if (kind === 'moon') moonAt(date, this.earthward).negate().normalize();
    this.wanderers = PLANETS.filter((other) => other !== kind && !(kind === 'moon' && other === 'earth')).map((other) => {
      const at = planetAt(other, date);
      const magnitude = magnitudeOf(other, eye, at, date);
      const au = at.sub(eye).length();
      return { kind: other, magnitude, au, way: at.divideScalar(au) };
    });
    const shape = this.planets.geometry;
    const { position, size, color } = shape.attributes as Record<string, THREE.BufferAttribute>;
    this.wanderers.forEach(({ kind: other, way, magnitude }, i) => {
      const [wide, light] = glow(magnitude);
      position.setXYZ(i, way.x, way.y, way.z);
      size.setX(i, wide);
      color.setXYZ(i, ...(new THREE.Color(COLORS[other]).multiplyScalar(light).toArray() as [number, number, number]));
    });
    shape.setDrawRange(0, this.wanderers.length);
    for (const part of [position, size, color]) part.needsUpdate = true;
    poleAt(kind, date, this.pole);
    if (ruled) return;
    this.ruled = date;
    this.equator.set([...circle(this.pole), ...circle(this.pole, RING), ...circle(this.pole, Math.PI - RING)]);
  }

  // 星座の線と、天球の線を出すか
  draw(figures: boolean, circles: boolean): void {
    this.figures.mesh.visible = figures && this.sky !== null;
    this.figure.mesh.visible = this.border.mesh.visible = figures && this.lit !== null;
    this.ecliptic.mesh.visible = this.equator.mesh.visible = circles;
  }

  // 目立たせている星座
  get chosen(): Constellation | null {
    return this.lit;
  }

  // 照準の先の星座を、境界と一緒に目立たせる
  highlight(constellation: Constellation | null): void {
    if (constellation === this.lit || !this.sky) return;
    this.lit = constellation;
    if (!constellation) return;
    this.figure.set(constellation.chains.flatMap((chain) => chain.slice(1).map((star, i): Segment => [chain[i].way, star.way])));
    this.border.set(this.sky.border(constellation));
  }

  // カメラの所へ動かす。far は星までの距離で、perPixel は画面の1px が見込む角度(ラジアン)
  update(dt: number, camera: THREE.PerspectiveCamera, far: number | null, perPixel: number): void {
    this.group.position.copy(camera.position);
    this.group.scale.setScalar(far ?? SHELL);
    this.wide.value = 0.5 * LINE * perPixel;
    if (this.stars) this.show.value = Math.min(1, this.show.value + dt / FADE);
  }
}
