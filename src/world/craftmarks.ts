import * as THREE from 'three';
import { BODIES } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import { crafts } from '../sky/crafts';
import type { Figure } from '../sky/geodesy';
import { compass } from '../sky/geodesy';
import type { Mark, Mission } from '../sky/missions';
import { apart } from '../sky/names';
import { about } from '../ui/words';
import type { Spot } from './charted';

// ============================================================
// 探査機が降りた所や、落ちた所の印(FR-81)
//  - 印の大きさは、画面で変わらない。丸が着陸、×が着陸の失敗、ひし形が衝突、下向きの三角が大気への突入。位置が確かめられていない物は、中を抜く
//  - 位置のずれの見込みが大きい物には、その広さの円を、地面に重ねる
//  - 出すのは、そのときの日時までに着いた物だけ
//  - 座標は、天体に固定したもので、赤道半径を1とする
// ============================================================

const SWIFT = 6;        // 現れたり消えたりする速さ
const SIZE = 5;         // 丸の半径(px)
const PICKED = 1.45;    // 照準の先の印の、大きさの倍率
const SMALL = [45, 90]; // 天体の半径がこの大きさ(px)より小さく見えるときは、印を出さない
const EDGE = 0.1;       // 正面からの見え方がこれより小さい、縁の近くの印は、選べない
const SHAPES: readonly Mark[] = ['land', 'lost', 'hit', 'air'];

// 地面の丸みや、向こう側の地面に、印の一部が隠れないよう、奥行きだけを手前の点のものにする
const NEARER = /* glsl */ `
uniform vec3 uEye;
vec4 nearer(vec4 at, vec3 here) {
  vec4 front = projectionMatrix * modelViewMatrix * vec4(mix(here, uEye, 0.06), 1.0);
  return vec4(at.xy, front.z / front.w * at.w, at.w);
}
`;

const VERT = /* glsl */ `
attribute vec3 spot, paint;
attribute vec4 look; // 形の番号、中を抜くか、見えるか、選ばれているか
uniform vec2 uView;  // 画面の大きさ(CSSの画素)
uniform float uShow;
varying vec2 vAt;
varying vec3 vPaint;
varying vec4 vLook;
${NEARER}
void main() {
  vAt = position.xy * ${(SIZE * PICKED + 6).toFixed(1)};
  vPaint = paint;
  vLook = look;
  vec4 at = projectionMatrix * modelViewMatrix * vec4(spot, 1.0);
  if (look.z * uShow < 0.01 || at.w < 0.001) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  at.xy += vAt * 2.0 / uView * at.w;
  gl_Position = nearer(at, spot);
}
`;

const FRAG = /* glsl */ `
uniform float uShow;
varying vec2 vAt;
varying vec3 vPaint;
varying vec4 vLook;
const float R = ${SIZE.toFixed(1)};
void main() {
  float grow = vLook.w > 0.5 ? ${PICKED} : 1.0;
  vec2 p = vAt / grow;
  float px = max(fwidth(vAt.x), 1e-4) / grow;
  float d;
  if (vLook.x < 0.5) d = length(p) - R;
  else if (vLook.x < 1.5) {
    vec2 q = abs(vec2(p.x + p.y, p.x - p.y)) * 0.7071;
    d = min(max(q.x - R * 1.1, q.y - 1.3), max(q.y - R * 1.1, q.x - 1.3));
  } else if (vLook.x < 2.5) d = (abs(p.x) + abs(p.y)) * 0.7071 - R * 0.86;
  else d = max(p.y - R * 0.75, abs(p.x) * 0.866 - p.y * 0.5 - R * 0.62);
  float body = 1.0 - smoothstep(-0.5 * px, 0.5 * px, d);
  float hole = vLook.y * (1.0 - smoothstep(-0.5 * px, 0.5 * px, d + (vLook.x > 0.5 && vLook.x < 1.5 ? 0.75 : 1.9)));
  float ring = (1.0 - smoothstep(1.1, 1.9, d)) * 0.82; // 明るい地の上でも見えるよう、暗いふちを付ける
  float halo = vLook.w * (1.0 - smoothstep(0.5, 1.1, abs(d - 2.9)));
  vec3 color = mix(vec3(0.01, 0.03, 0.07), vPaint, body * (1.0 - 0.86 * hole));
  color = mix(color, vec3(1.0), halo);
  float solid = max(max(body, ring), halo) * uShow * vLook.z;
  if (solid < 0.01) discard;
  gl_FragColor = vec4(color, solid);
}
`;

// 位置のずれの見込みの円。地面に接する板に描く
const ROUND_VERT = /* glsl */ `
attribute vec3 spot, east, north;
attribute float seen;
uniform float uShow;
varying vec2 vAt;
varying float vShow;
${NEARER}
void main() {
  vAt = position.xy * 1.06;
  vShow = seen * uShow;
  vec3 here = spot + east * vAt.x + north * vAt.y;
  gl_Position = vShow < 0.01 ? vec4(0.0, 0.0, 2.0, 1.0) : nearer(projectionMatrix * modelViewMatrix * vec4(here, 1.0), here);
}
`;
const ROUND_FRAG = /* glsl */ `
varying vec2 vAt;
varying float vShow;
void main() {
  float r = length(vAt);
  float px = max(fwidth(r), 1e-5);
  float line = 1.0 - smoothstep(0.5, 1.2, abs(r - 1.0) / px);
  float wide = smoothstep(7.0, 16.0, 1.0 / px); // 印より小さく見えるときは、描かない
  float solid = max(line * 0.9, 0.07 * step(r, 1.0)) * vShow * wide;
  if (solid < 0.01) discard;
  gl_FragColor = vec4(vec3(1.0), solid);
}
`;

const CORNERS = new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]);

interface Site {
  one: Mission;
  spot: Spot;
  at: THREE.Vector3;
  up: THREE.Vector3;
  from: number; // 降りた日時や、落ちた日時
  rank: number; // 名前を先に出す順。小さいほど先
  facing: number; // 正面からどれだけ見えているか。まだ着いていないか、見えない所なら-1
}

export class CraftMarks {
  readonly group = new THREE.Group();
  private sites: Site[] = [];
  private looks: THREE.InstancedBufferAttribute | null = null;
  private rounds: { seen: THREE.InstancedBufferAttribute; of: number[] } | null = null;
  private readonly uniforms;
  private chosen: Mission | null = null;
  private date = 0;
  private built = false; // 記録を読み込めたら、初めて出すときに作る

  // eye は、天体に固定した座標でのカメラの位置で、天体の描画と同じ物を使う
  constructor(private readonly kind: BodyKind, private readonly figure: Figure, private readonly eye: THREE.IUniform<THREE.Vector3>) {
    this.uniforms = { uView: { value: new THREE.Vector2(1, 1) }, uEye: eye, uShow: { value: 0 } };
    this.group.visible = false;
  }

  private build(): void {
    const { MARKS, isTarget, markDate, markOf, missionsOf, rankOf, spotOf, startOf, vague } = crafts()!;
    const { kind, figure } = this;
    this.built = true;
    if (!isTarget(kind)) return;
    this.sites = missionsOf(kind).flatMap((one) => {
      const spot = spotOf(one);
      if (!spot) return [];
      const [at, up, north] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      figure.place(spot, at);
      figure.axes(spot, up, north);
      return [{ one, spot, at, up, from: startOf(markDate(one)), rank: rankOf(one), facing: -1 }];
    }).sort((a, b) => b.rank - a.rank || b.from - a.from); // 先に出す物ほど、上に重ねる
    const count = this.sites.length;
    const color = new THREE.Color();
    const fill = (of: (site: Site) => readonly number[], size: number) => new THREE.InstancedBufferAttribute(Float32Array.from(this.sites.flatMap((site) => [...of(site)])), size);
    this.looks = fill(({ one }) => [SHAPES.indexOf(markOf(one)), vague(one) ? 1 : 0, 0, 0], 4).setUsage(THREE.DynamicDrawUsage);
    this.add(VERT, FRAG, count, {
      spot: fill(({ at }) => at.toArray(), 3), look: this.looks,
      paint: fill(({ one }) => color.setStyle(MARKS[markOf(one)].color, THREE.LinearSRGBColorSpace).toArray(), 3),
    }, 4);
    const of = this.sites.flatMap(({ one }, i) => (one.off ? [i] : []));
    if (!of.length) return;
    const [spots, easts, norths]: [number[], number[], number[]] = [[], [], []];
    const [up, north, east] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (const i of of) {
      const { one, spot, at } = this.sites[i];
      const wide = one.off! / BODIES[kind].equator;
      figure.axes(spot, up, north);
      east.crossVectors(north, up);
      spots.push(...at.clone().addScaledVector(up, 0.0006).toArray());
      easts.push(...east.multiplyScalar(wide).toArray());
      norths.push(...north.multiplyScalar(wide).toArray());
    }
    this.rounds = { seen: new THREE.InstancedBufferAttribute(new Float32Array(of.length), 1).setUsage(THREE.DynamicDrawUsage), of };
    const line = (values: number[]) => new THREE.InstancedBufferAttribute(Float32Array.from(values), 3);
    this.add(ROUND_VERT, ROUND_FRAG, of.length, { spot: line(spots), east: line(easts), north: line(norths), seen: this.rounds.seen }, 3);
  }

  private add(vertexShader: string, fragmentShader: string, count: number, attributes: Record<string, THREE.InstancedBufferAttribute>, renderOrder: number): void {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex([0, 1, 2, 2, 1, 3]);
    geometry.setAttribute('position', new THREE.BufferAttribute(CORNERS, 3));
    for (const [name, values] of Object.entries(attributes)) geometry.setAttribute(name, values);
    geometry.instanceCount = count;
    const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    this.group.add(mesh);
  }

  // half は、天体の見かけの半径(px)。gone は、切り開いて取り除いた所か。wide と tall は、画面の大きさ(CSSの画素)
  update(dt: number, on: boolean, date: number, half: number, gone: (spot: Spot) => boolean, wide: number, tall: number): void {
    const { uShow, uView } = this.uniforms;
    this.date = date;
    if (on && !this.built && crafts()) this.build();
    const show = on && this.looks ? THREE.MathUtils.smoothstep(half, SMALL[0], SMALL[1]) : 0;
    uShow.value += (show - uShow.value) * (1 - Math.exp(-SWIFT * dt));
    this.group.visible = uShow.value > 0.01;
    uView.value.set(wide, tall);
    if (!this.group.visible || !this.looks) return;
    const to = new THREE.Vector3();
    this.sites.forEach((site, i) => {
      const facing = site.from > date || gone(site.spot) ? -1 : to.copy(this.eye.value).sub(site.at).normalize().dot(site.up);
      site.facing = on ? facing : -1;
      this.looks!.setZ(i, THREE.MathUtils.smoothstep(facing, 0, EDGE));
      this.looks!.setW(i, site.one === this.chosen ? 1 : 0);
    });
    this.looks.needsUpdate = true;
    if (!this.rounds) return;
    const { seen, of } = this.rounds;
    of.forEach((site, i) => seen.setX(i, THREE.MathUtils.smoothstep(this.sites[site].facing, 0, EDGE)));
    seen.needsUpdate = true;
  }

  // from から dir(長さ1)の向きに見える印のうち、reach(ラジアン)より近くにある、いちばん近い物
  near(from: THREE.Vector3, dir: THREE.Vector3, reach: number): Site | null {
    if (!this.group.visible) return null;
    let best: Site | null = null;
    let least = reach;
    const to = new THREE.Vector3();
    for (const site of this.sites) {
      if (site.facing < EDGE) continue;
      const off = to.copy(site.at).sub(from).angleTo(dir);
      if (off < least) [best, least] = [site, off];
    }
    return best;
  }

  // spot からいちばん近い印の名前と、方角と距離。印を出していなければ、空
  hint(spot: Spot): string {
    if (!this.group.visible) return '';
    let best: Site | null = null;
    let least = Infinity;
    for (const site of this.sites) {
      const off = site.from > this.date ? Infinity : apart(spot, site.spot);
      if (off < least) [best, least] = [site, off];
    }
    if (!best) return 'この日時までに着いた探査機は、ない';
    const { degToRad, radToDeg } = THREE.MathUtils;
    const [p, q, turn] = [spot.lat, best.spot.lat, best.spot.lon - spot.lon].map(degToRad);
    const way = radToDeg(Math.atan2(Math.sin(turn) * Math.cos(q), Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(turn)));
    return `いちばん近い印は、${best.one.name}(${compass(way)}へ${about(1000 * degToRad(least) * BODIES[this.kind].mean)})`;
  }

  // 照準の先の印を、大きくする
  pick(one: Mission | null): void {
    this.chosen = one;
  }

  // 見えている印を、名前を先に出す順に
  get seen(): readonly Site[] {
    if (!this.group.visible) return [];
    const seen = this.sites.filter(({ facing }) => facing >= EDGE).reverse();
    return seen.filter(({ one }) => one === this.chosen).concat(seen.filter(({ one }) => one !== this.chosen));
  }

  close(): void {
    for (const mesh of this.group.children as THREE.Mesh[]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.group.removeFromParent();
  }
}
