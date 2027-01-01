import * as THREE from 'three';
import { LINE_COLORS, magnetOf, magnetismOf } from '../sky/magnetism';
import type { MagnetKind } from '../sky/magnetism';
import type { Line, Shape } from '../sky/harmonics';
import { epochOf, reachOf, traceField } from './magnetics';

// ============================================================
// 天体のまわりの磁力線と、自転の軸・棒磁石とみなした軸(FR-80)
//  - 線は、画面での太さが変わらない帯で描く。色は、そこでの磁場の向きで、橙が真上、青が真下、白が水平
//  - 磁力線の密度は、地面での磁場の強さに合わせてある。遠くでは、太陽風や、まわりを流れる電流の影響が大きくなるので、薄くして終える
//  - 座標は、天体に固定したもので、赤道半径を1とする
// ============================================================

const NEW = 4;      // 線の最初の点の目印。向きの値に足しておく
const WIDE = 1.5;   // 線の太さ(px)
const SWIFT = 5;    // 現れたり消えたりする速さ
const SPIN = 0.42;  // 自転の軸と、棒磁石とみなした軸の、地面から出ている長さ
const BAR = 0.28;
const WHITE = '#ffffff';
const GOLD = '#ffd75e';

const VERT = /* glsl */ `
attribute vec4 from, to; // 線の上の、隣り合う2つの点と、そこでの向き(真上なら1、真下なら-1)
uniform vec2 uView;      // 画面の大きさ(CSSの画素)
uniform vec3 uEye;       // カメラの位置
uniform float uWide, uFar;
uniform float uBare;     // 天体の手前の線を、どれだけ薄くするか
varying float vTone, vSide, vShow;
void main() {
  vec4 a = projectionMatrix * modelViewMatrix * vec4(from.xyz, 1.0);
  vec4 b = projectionMatrix * modelViewMatrix * vec4(to.xyz, 1.0);
  float least = 0.001; // カメラの後ろへ回る線は、手前で切る
  float start = a.w < least ? (least - a.w) / (b.w - a.w) : 0.0;
  float stop = b.w < least ? (least - a.w) / (b.w - a.w) : 1.0;
  if (to.w > 2.0 || max(a.w, b.w) < least) { // 次の線との間
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  vec4 p = mix(a, b, start);
  vec4 q = mix(a, b, stop);
  vec2 way = (q.xy / q.w - p.xy / p.w) * uView;
  way = length(way) > 1e-4 ? normalize(way) : vec2(1.0, 0.0);
  float at = mix(start, stop, position.y);
  gl_Position = mix(a, b, at);
  vSide = position.x * (0.5 * uWide + 2.0);
  gl_Position.xy += vec2(-way.y, way.x) * vSide * 2.0 / uView * gl_Position.w;
  vec3 here = mix(from.xyz, to.xyz, at);
  vTone = mix(from.w > 2.0 ? from.w - ${NEW}.0 : from.w, to.w, at);
  // 遠くと、カメラのすぐ前と、天体の向こう側では、薄くする
  vec3 sight = normalize(uEye);
  float near = dot(here, sight);
  vShow = (1.0 - smoothstep(0.7 * uFar, uFar, length(here))) * smoothstep(0.02, 0.3, distance(here, uEye)) * mix(0.5, 1.0, smoothstep(-2.0, 0.5, near));
  vShow *= 1.0 - uBare * smoothstep(-0.1, 0.4, near) * (1.0 - smoothstep(0.85, 1.15, length(here - near * sight)));
}
`;

const FRAG = /* glsl */ `
uniform vec3 uOut, uLevel, uInto;
uniform float uWide, uShow;
varying float vTone, vSide, vShow;
void main() {
  float px = max(fwidth(vSide), 1e-4);
  float off = abs(vSide);
  float line = 1.0 - smoothstep(0.5 * uWide - 0.5 * px, 0.5 * uWide + 0.5 * px, off);
  float edge = 0.45 * (1.0 - smoothstep(0.5 * uWide + 0.5, 0.5 * uWide + 2.0, off)); // 明るい地の上でも見えるよう、暗いふちを付ける
  float solid = max(line, edge) * vShow * uShow;
  if (solid < 0.004) discard;
  vec3 color = vTone > 0.0 ? mix(uLevel, uOut, vTone) : mix(uLevel, uInto, -vTone);
  gl_FragColor = vec4(color * line / max(max(line, edge), 1e-4), solid);
}
`;

const CORNERS = new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]);

// 点を並べたものから、帯の形を作る
function ribbon(lines: readonly Line[]): THREE.InstancedBufferGeometry {
  const points = new Float32Array(lines.reduce((sum, line) => sum + line.length, 0));
  let at = 0;
  for (const line of lines) {
    points.set(line, at);
    points[at + 3] += NEW;
    at += line.length;
  }
  const geometry = new THREE.InstancedBufferGeometry();
  const data = new THREE.InstancedInterleavedBuffer(points, 4);
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  geometry.setAttribute('position', new THREE.BufferAttribute(CORNERS, 3)); // 使い回すと、ほかの線を消したときに、一緒に消えてしまう
  geometry.setAttribute('from', new THREE.InterleavedBufferAttribute(data, 4, 0));
  geometry.setAttribute('to', new THREE.InterleavedBufferAttribute(data, 4, 4)); // 1つ先の点
  geometry.instanceCount = Math.max(0, points.length / 4 - 1);
  return geometry;
}

interface Tip {
  title: string;
  color: string;
  spots: THREE.Vector3[]; // 名前を置ける所。軸の端から、地面の近くまで
}

export class FieldLines {
  readonly group = new THREE.Group();
  private readonly uniforms;
  private readonly bare: THREE.IUniform<number>; // 切り口の手前の線を、どれだけ薄くするか。軸は薄くしない
  private readonly lines: THREE.Mesh;
  private readonly axes: THREE.Mesh[] = [];
  private lineList: Line[] = [];
  private epoch = '';   // 描いてある磁力線の年代と、いま計算している年代
  private asked = '';
  private tips: Tip[] = [];
  private closed = false;

  // eye は、天体に固定した座標でのカメラの位置で、天体の描画と同じ物を使う
  constructor(private readonly kind: MagnetKind, private readonly shape: Shape, eye: THREE.IUniform<THREE.Vector3>, private readonly small: boolean) {
    this.uniforms = { uView: { value: new THREE.Vector2(1, 1) }, uEye: eye, uShow: { value: 0 } };
    this.bare = { value: 0 };
    this.lines = this.meshOf([], WIDE, reachOf(kind), LINE_COLORS.out, LINE_COLORS.level, LINE_COLORS.into, this.bare);
    this.group.add(this.lines);
    this.group.visible = false;
  }

  private meshOf(lines: readonly Line[], wide: number, far: number, out: string, level: string, into: string, bare: THREE.IUniform<number>): THREE.Mesh {
    const color = (text: string) => ({ value: new THREE.Color().setStyle(text, THREE.LinearSRGBColorSpace) });
    const mesh = new THREE.Mesh(ribbon(lines), new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, uBare: bare, uWide: { value: wide }, uFar: { value: far }, uOut: color(out), uLevel: color(level), uInto: color(into) },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    return mesh;
  }

  // 軸を引く。岩に残った磁場では、棒磁石の形にならないので、自転の軸だけ
  private drawAxes(date: number): void {
    const field = magnetismOf(this.kind, date);
    if (!field) return;
    for (const axis of this.axes) this.drop(axis);
    this.axes.length = 0;
    const { flat } = this.shape;
    const draw = (from: THREE.Vector3, to: THREE.Vector3, color: string) => {
      const mesh = this.meshOf([Float32Array.from([...from.toArray(), 0, ...to.toArray(), 0])], 2, 9, color, color, color, { value: 0 });
      this.axes.push(mesh);
      this.group.add(mesh);
    };
    // middle から way の向きへ進んで、地面を long だけこえた所まで
    const along = (middle: THREE.Vector3, way: THREE.Vector3, long: number): THREE.Vector3[] => {
      const round = (v: THREE.Vector3) => new THREE.Vector3(v.x, v.y / flat, v.z); // 地面が、半径1の球になる座標
      const [from, to] = [round(middle), round(way)];
      const [a, b, c] = [to.lengthSq(), from.dot(to), from.lengthSq() - 1];
      const ground = (-b + Math.sqrt(b * b - a * c)) / a;
      return [1, 0.55, 0.15].map((part) => middle.clone().addScaledVector(way, ground + long * part));
    };
    const [middle, up] = [new THREE.Vector3(), new THREE.Vector3(0, 1, 0)];
    const north = along(middle, up, SPIN);
    draw(north[0].clone().negate(), north[0], WHITE);
    this.tips = [{ title: '自転の軸(北)', color: WHITE, spots: north }];
    if (magnetOf(this.kind).crust) return;
    middle.set(...field.dipole.centre);
    const way = new THREE.Vector3(...field.dipole.axis);
    const [out, into] = [along(middle, way, BAR), along(middle, way.clone().negate(), BAR)];
    draw(into[0], out[0], GOLD);
    this.tips.unshift({ title: '磁力線が出る極', color: LINE_COLORS.out, spots: out }, { title: '磁力線が入る極', color: LINE_COLORS.into, spots: into });
  }

  private drop(mesh: THREE.Mesh): void {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }

  // 磁力線を計算させる。はじめは、できた分から描き、年代が変わったときは、そろってから入れ替える
  private ask(date: number): void {
    const { kind, shape, small } = this;
    const epoch = epochOf(kind, date);
    if (this.asked || this.epoch === epoch) return;
    this.asked = epoch;
    const first = !this.epoch;
    let made: Line[] = [];
    traceField(kind, date, shape, small, (lines, done) => {
      if (this.closed) return;
      made = made.concat(lines);
      if (done) [this.epoch, this.asked] = [epoch, ''];
      if (!done && !first) return;
      this.lineList = made;
      this.lines.geometry.dispose();
      this.lines.geometry = ribbon(made);
      if (done) this.drawAxes(date);
    }).catch((error) => {
      console.warn('磁力線を描けませんでした', error);
      window.setTimeout(() => { this.asked = ''; }, 8000);
    });
  }

  // bare は、天体の手前の線を薄くする度合い。wide と tall は、画面の大きさ(CSSの画素)
  update(dt: number, on: boolean, bare: number, date: number, wide: number, tall: number): void {
    const { uShow, uView } = this.uniforms;
    this.bare.value = 0.85 * bare;
    if (on) this.ask(date);
    uShow.value += ((on ? 1 : 0) - uShow.value) * (1 - Math.exp(-SWIFT * dt));
    this.group.visible = uShow.value > 0.01;
    uView.value.set(wide, tall);
  }

  // 軸の端の名前と、その場所
  get ends(): readonly Tip[] {
    return this.group.visible ? this.tips : [];
  }

  get count(): number {
    return this.lineList.length;
  }

  close(): void {
    this.closed = true;
    this.drop(this.lines);
    this.axes.forEach((axis) => this.drop(axis));
    this.group.removeFromParent();
  }
}
