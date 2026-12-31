import * as THREE from 'three';
import type { Body } from '../freeflight';
import { PLANETS, KM_PER_UNIT, radiusOf, BODIES } from '../sky/bodies';
import type { BodyKind, PlanetKind } from '../sky/bodies';
import { Frame, moonAt, planetAt } from '../sky/orbits';
import type { Globe } from './globe';
import { MappedGlobe } from './mapped';

// ============================================================
// 訪れている惑星のまわりの宇宙(FR-70)。惑星が原点にあり、大きさも月までの距離も実際と同じ縮尺(1単位 = 127.42km)
//  - 軌道面が水平で、太陽はいつも同じ方角にある。自転の軸の傾きと、ほかの惑星の方角は、日時から計算する
//  - 地球だけは、降りる場所が昼になるように回して見せる(自転の軸は立てたまま)
// ============================================================

const FARTHEST = 6000; // これより遠い天体は、見える大きさを変えずに、この距離に縮めて描く。星空の手前に収めるため
const LIT = 0.5;       // 着いたときに見る向き。太陽の方向からの角度(ラジアン)

const VIEW: Partial<Record<BodyKind, number>> = { earth: 3, saturn: 4.2, uranus: 4.3 }; // 見渡す距離(半径の倍率)。輪のある惑星では、輪まで見えるように

export interface Other {
  kind: PlanetKind;
  way: THREE.Vector3; // 向き
  au: number;         // 距離(天文単位)
}

export interface Views {
  names: boolean;
  grid: boolean;
  plain: boolean;
  spin: boolean;
}

const LIGHTS: Record<PlanetKind, string> = {
  mercury: '#d8cfc4', venus: '#fff6d8', earth: '#bfe0ff', mars: '#ffb08a', jupiter: '#ffeed2', saturn: '#f7e6b0', uranus: '#bdeef0', neptune: '#a9c4ff',
};

export class Region {
  readonly group = new THREE.Group();
  readonly bodies: Body[] = [];
  readonly globes: MappedGlobe[] = [];
  readonly others: Other[];
  readonly sun: THREE.Vector3;
  au = 1; // 太陽からの距離(天文単位)
  private readonly frame: Frame;
  private readonly lights: THREE.Points;
  private readonly tmp = new THREE.Vector3();
  private readonly here = new THREE.Vector3();

  // earth は、雲と夜の光まで描いた地球。ほかの惑星では使わない
  constructor(readonly kind: PlanetKind, sun: THREE.Vector3, private readonly earth: Globe, small: boolean) {
    this.sun = kind === 'earth' ? sun.clone() : sun.clone().setY(0).normalize();
    this.frame = new Frame(kind, this.sun);
    for (const member of (kind === 'earth' ? ['earth', 'moon'] : [kind]) as BodyKind[]) {
      const globe = new MappedGlobe(member, small);
      this.globes.push(globe);
      this.group.add(globe.group);
      this.bodies.push({ name: BODIES[member].name, kind: member, pos: new THREE.Vector3(), radius: radiusOf(member), view: 4 * radiusOf(member) });
    }
    this.others = PLANETS.filter((other) => other !== kind).map((other) => ({ kind: other, way: new THREE.Vector3(), au: 0 }));
    // ほかの惑星は、点の光に見える
    const shape = new THREE.BufferGeometry();
    shape.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.others.length * 3), 3));
    shape.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.others.flatMap((other) => new THREE.Color(LIGHTS[other.kind]).toArray())), 3));
    this.lights = new THREE.Points(shape, new THREE.PointsMaterial({ size: 4, sizeAttenuation: false, vertexColors: true, depthWrite: false }));
    this.lights.frustumCulled = false;
    this.group.add(this.lights);
  }

  body(kind: BodyKind): Body | undefined {
    return this.bodies.find((body) => body.kind === kind);
  }

  globe(kind: BodyKind): MappedGlobe | undefined {
    return this.globes.find((globe) => globe.kind === kind);
  }

  // 着く前に地図を取り寄せる
  request(near: boolean): void {
    for (const globe of this.globes) globe.request(near);
  }

  get ready(): boolean {
    return this.globes[0].kind === 'earth' || this.globes[0].ready;
  }

  // 天体をその日時の位置と向きにする。月が動いた分だけ、moved(月の動き) を呼ぶ
  move(date: number, moved?: (kind: BodyKind, by: THREE.Vector3) => void): void {
    const { frame, kind, tmp } = this;
    frame.set(date);
    planetAt(kind, date, this.here);
    this.au = this.here.length();
    this.others.forEach((other, i) => {
      planetAt(other.kind, date, other.way).sub(this.here);
      other.au = other.way.length();
      frame.turn(other.way.divideScalar(other.au));
      (this.lights.geometry.attributes.position as THREE.BufferAttribute).setXYZ(i, ...tmp.copy(other.way).multiplyScalar(FARTHEST).toArray());
    });
    this.lights.geometry.attributes.position.needsUpdate = true;
    for (const [i, body] of this.bodies.entries()) {
      if (body.kind === 'moon') {
        frame.turn(moonAt(date, tmp).divideScalar(KM_PER_UNIT));
        const by = tmp.clone().sub(body.pos);
        body.pos.copy(tmp);
        moved?.('moon', by);
      }
      if (body.kind === 'earth') this.globes[i].group.quaternion.setFromAxisAngle(tmp.set(0, 1, 0), this.earth.spin.angle);
      else frame.orient(body.kind, date, this.globes[i].group.quaternion);
    }
  }

  // aspect は画面の横÷縦。天体や輪が画面に収まる距離も、ここで決める
  update(dt: number, eye: THREE.Vector3, tilt: number, aspect: number, views: Views): void {
    const side = Math.atan(Math.tan(tilt) * aspect);
    this.lights.position.copy(eye);
    for (const [i, globe] of this.globes.entries()) {
      const body = this.bodies[i];
      body.view = Math.max(body.radius * (VIEW[body.kind] ?? 3.2), (1.12 * globe.reach) / Math.sin(side));
      const near = Math.min(1, FARTHEST / this.tmp.copy(body.pos).sub(eye).length());
      globe.group.position.copy(eye).addScaledVector(this.tmp, near);
      globe.group.scale.setScalar(body.radius * near);
      if (body.kind === 'earth') {
        const mapped = globe.layer !== 'look';
        this.earth.group.visible = !mapped;
        this.earth.group.position.copy(globe.group.position);
        this.earth.group.scale.setScalar(near);
        for (const part of globe.group.children) part.visible = mapped;
      }
      globe.update(dt, this.sun, eye, views.plain, views.grid);
    }
  }

  // 着いたときの、天体を見る向き(天体の中心から見た機体の向き)。昼の側を少し斜めから見る
  approach(kind: BodyKind): THREE.Vector3 {
    const out = this.sun.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), LIT).setY(this.sun.y + 0.22).normalize();
    if (kind !== 'saturn') return out;
    // 土星では、輪の日の当たる面が見える高さへ回る
    const pole = new THREE.Vector3(0, 1, 0).applyQuaternion(this.globes[0].group.quaternion);
    return out.addScaledVector(pole, 0.36 * Math.sign(this.sun.dot(pole)) - out.dot(pole)).normalize();
  }

  close(): void {
    for (const globe of this.globes) globe.close();
    this.lights.geometry.dispose();
    (this.lights.material as THREE.Material).dispose();
    this.group.removeFromParent();
  }
}
