import * as THREE from 'three';
import type { BodyKind } from '../sky/bodies';
import { STUFF, interiorOf } from '../sky/interiors';
import type { Depth, Interior } from '../sky/interiors';

// ============================================================
// 天体を切り開いた切り口(FR-79)。90度の幅のくさび形を取り除き、中心までの層を見せる
//  - 球の頂点を、くさびの外へ寄せて、空きを作る。画素を捨てないので、ふちがなめらかで、ふだんの描画の重さも変わらない
//  - 切り口は、北を上にして折れた2枚の半円で、くさびの真ん中を、見る人へ向ける。層の厚さは、実際と同じ比で描く
//  - 位置の計算は、半径1の球に直して行う。つぶれた天体では、どの層も、表面と同じ形につぶれているとして描く
//  - 「切り口の座標」では、x がくさびの真ん中の向き、y が折れ目で、角度は x から -z へ測る(経度と同じ)
// ============================================================

const OPEN = Math.PI / 4; // 開いたときの角度の半分(ラジアン)
const SWIFT = 6;          // 開け閉めの速さ
const RIM = 1.0006;       // 切り口を、表面からわずかに出して、合わせ目にすき間が見えないようにする
const LINE = 0.55;        // 層の境目の線の濃さ
const NEAR = 1e-5;        // 2枚の切り口の折れ目を狙ったとき、計算の誤差で、どちらにも当たらないことがないようにする余裕

// 球の頂点の計算。uTurn は、切り口の座標から天体の座標へ直す回転。uHalf は、開いている角度の半分で、閉じているときは0
export const SPREAD = /* glsl */ `
uniform mat3 uTurn;
uniform float uHalf;
vec3 spread(vec3 at, float along) {
  if (uHalf <= 0.0) return at;
  float a = 3.14159265 + (along - 0.5) * 2.0 * (3.14159265 - uHalf);
  return uTurn * vec3(cos(a) * length(at.xz), at.y, -sin(a) * length(at.xz));
}
`;

const VERT = /* glsl */ `
uniform vec3 uShape;
uniform mat3 uTurn;
uniform float uHalf;
varying vec2 vOn;    // 切り口の上の位置。折れ目からの距離と、折れ目に沿った高さ
varying float vSide; // どちらの切り口か(1か-1)
void main() {
  vOn = position.xy * ${RIM};
  vSide = position.z;
  float a = position.z * uHalf;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(uTurn * vec3(vOn.x * cos(a), vOn.y, -vOn.x * sin(a)) * uShape, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform vec4 uShells[SHELLS]; // 層の色と、外側の半径
uniform float uSoft[SHELLS];  // 外側の境目がぼやけている幅の半分。はっきりした境目では0
uniform float uPicked, uGlow; // 照準の先の層と、その明るさ
varying vec2 vOn;
varying float vSide;
void main() {
  float r = length(vOn);
  float px = max(fwidth(r), 1e-6);
  vec3 color = uShells[0].rgb;
  float line = 0.0;
  for (int i = 0; i < SHELLS - 1; i++) {
    float top = uShells[i].w;
    color = mix(color, uShells[i + 1].rgb, smoothstep(-1.0, 1.0, (r - top) / max(uSoft[i], 0.7 * px)));
    // 境目の線。薄い層が線に隠れないよう、狭く見えるときは引かない
    float thin = min(top - (i > 0 ? uShells[i - 1].w : 0.0), uShells[i + 1].w - top) / px;
    if (uSoft[i] == 0.0) line = max(line, (1.0 - smoothstep(0.3, 1.3, abs(r - top) / px)) * smoothstep(4.0, 12.0, thin));
  }
  color = mix(color, vec3(0.02, 0.04, 0.09), ${LINE} * line);
  for (int i = 0; i < SHELLS; i++) {
    if (float(i) == uPicked) color = mix(color, vec3(1.0), uGlow * step(i > 0 ? uShells[i - 1].w : -1.0, r) * step(r, i < SHELLS - 1 ? uShells[i].w : 2.0));
  }
  // 2枚の向きの違いと、奥の折れ目が分かるように、明るさを少し変える
  color *= (vSide < 0.0 ? 0.86 : 1.0) * mix(0.88, 1.0, smoothstep(0.0, 0.28, vOn.x));
  color = mix(color, vec3(0.86, 0.93, 1.0), 0.55 * smoothstep(1.0 - 1.6 * px, 1.0 - 0.4 * px, r));
  gl_FragColor = vec4(color, 1.0);
}
`;

// 2枚の半円。頂点の位置は、折れ目からの距離・高さ・どちら側か。ふちの点は、球の頂点の段に合わせる
const fans = new Map<number, THREE.BufferGeometry>();
function fan(rows: number): THREE.BufferGeometry {
  const made = fans.get(rows);
  if (made) return made;
  const [points, index]: [number[], number[]] = [[], []];
  for (const side of [-1, 1]) {
    const hub = points.length / 3;
    points.push(0, 0, side);
    for (let i = 0; i <= rows; i++) {
      const a = (Math.PI * i) / rows;
      points.push(Math.sin(a), Math.cos(a), side);
      if (i) index.push(hub, hub + i, hub + i + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(index);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), RIM);
  fans.set(rows, geometry);
  return geometry;
}

// 層の名前を置ける所。どちらの切り口か(0なら、折れ目の上)と、中心から見た高さの角度(ラジアン)
const SPOTS: readonly (readonly [side: -1 | 0 | 1, tilt: number])[] = [
  [0, Math.PI / 2], [0, -Math.PI / 2], [1, 0.9], [-1, 0.9], [1, -0.9], [-1, -0.9], [1, 0], [-1, 0], [1, 0.45], [-1, 0.45], [1, -0.45], [-1, -0.45], [1, 1.3], [-1, 1.3],
];

export class Cutaway {
  readonly mesh: THREE.Mesh;
  readonly uniforms = { uTurn: { value: new THREE.Matrix3() }, uHalf: { value: 0 } }; // 球を描くシェーダーにも、そのまま渡す
  readonly inside: Interior;
  readonly way = new THREE.Vector3(1, 0, 0); // くさびの真ん中の向き(半径1の球に直した座標)
  open = false; // 開いているか、開きかけている
  private readonly material: THREE.ShaderMaterial;
  private readonly back = new THREE.Matrix3(); // 天体の座標から、切り口の座標へ直す回転
  private picked: number | null = null;

  constructor(kind: BodyKind, shape: THREE.Vector3) {
    this.inside = interiorOf(kind);
    const { shells, radius } = this.inside;
    this.material = new THREE.ShaderMaterial({
      defines: { SHELLS: shells.length },
      uniforms: {
        ...this.uniforms, uShape: { value: shape }, uPicked: { value: -1 }, uGlow: { value: 0 },
        uShells: { value: shells.map(({ stuff, top }) => {
          const { r, g, b } = new THREE.Color().setStyle(STUFF[stuff].color, THREE.LinearSRGBColorSpace);
          return new THREE.Vector4(r, g, b, top / radius);
        }) },
        uSoft: { value: shells.map(({ soft = 0 }) => soft / 2 / radius) },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(fan(16), this.material);
    this.mesh.visible = false;
  }

  // 開いている角度の半分(ラジアン)。閉じきっていれば0
  get half(): number {
    return this.uniforms.uHalf.value;
  }

  // way(長さ1)の向きを真ん中にして開く。null なら閉じる
  face(way: THREE.Vector3 | null): void {
    this.open = way !== null;
    if (!way) return;
    const { x, y, z } = this.way.copy(way);
    const level = Math.hypot(x, z) || 1e-9;
    const [c, s] = [x / level, -z / level];
    const turn = this.uniforms.uTurn.value.set(x, -y * c, s, y, level, 0, z, y * s, c);
    this.back.copy(turn).transpose();
  }

  // rows は、球の縦の分け方
  update(dt: number, rows: number): void {
    const { uHalf } = this.uniforms;
    const to = this.open ? OPEN : 0;
    uHalf.value += (to - uHalf.value) * (1 - Math.exp(-SWIFT * dt));
    if (Math.abs(uHalf.value - to) < 2e-3) uHalf.value = to;
    this.mesh.visible = uHalf.value > 0;
    if (!this.mesh.visible) return;
    this.mesh.geometry = fan(rows);
    const { uPicked, uGlow } = this.material.uniforms;
    if (this.picked !== null) uPicked.value = this.picked;
    uGlow.value += ((this.picked === null ? 0 : 0.2) - uGlow.value) * (1 - Math.exp(-10 * dt));
  }

  // 照準の先の層を、明るくする
  pick(shell: number | null): void {
    this.picked = shell;
  }

  // 中心から見て、取り除いた所の向きか。at は書きかえる
  gone(at: THREE.Vector3): boolean {
    const { x, z } = at.applyMatrix3(this.back);
    return Math.abs(Math.atan2(z, x)) < this.half;
  }

  // from から dir へ steps だけ進んで表面に着いたあと、取り除いた所を通って当たる切り口。当たった所を from に入れる
  hit(from: THREE.Vector3, dir: THREE.Vector3, steps: number): Depth | null {
    const [o, d] = [from.clone().applyMatrix3(this.back), dir.clone().applyMatrix3(this.back)];
    let nearest = Infinity;
    for (const side of [-1, 1]) {
      const [c, s] = [Math.cos(side * this.half), Math.sin(side * this.half)];
      const to = -(o.x * s + o.z * c) / (d.x * s + d.z * c);
      const at = o.clone().addScaledVector(d, to);
      if (to >= steps - NEAR && to < nearest && at.x * c - at.z * s >= -NEAR && at.length() <= RIM) nearest = to;
    }
    if (nearest === Infinity) return null;
    from.addScaledVector(dir, nearest);
    return this.inside.look(from.length() * this.inside.radius);
  }

  // 層の名前と、それを置ける所(半径1の球に直した位置)。厚い層から並べる
  labels(): { title: string; color: string; spots: THREE.Vector3[] }[] {
    const { inside, half, uniforms: { uTurn } } = this;
    return inside.shells.map(({ name, stuff, top }, i) => {
      const bottom = inside.floor(i);
      const r = (bottom + top) / 2 / inside.radius;
      return {
        title: name, color: STUFF[stuff].color, thick: top - bottom,
        spots: SPOTS.map(([side, tilt]) => {
          const [level, a] = [r * Math.cos(tilt), side * half];
          return new THREE.Vector3(level * Math.cos(a), r * Math.sin(tilt), -level * Math.sin(a)).applyMatrix3(uTurn.value);
        }),
      };
    }).sort((a, b) => b.thick - a.thick);
  }

  close(): void {
    this.material.dispose();
  }
}
