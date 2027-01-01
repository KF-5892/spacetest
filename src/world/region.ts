import * as THREE from 'three';
import type { Body } from '../freeflight';
import { PLANETS, KM_PER_UNIT, radiusOf, BODIES } from '../sky/bodies';
import type { BodyKind, PlanetKind } from '../sky/bodies';
import { Frame, moonAt, planetAt, poleAt } from '../sky/orbits';
import type { Views } from './charted';
import type { Globe } from './globe';
import { MappedGlobe } from './mapped';

// ============================================================
// 訪れている惑星のまわりの宇宙(FR-70)。惑星が原点にあり、大きさも月までの距離も実際と同じ縮尺(1単位 = 127.42km)
//  - 軌道面が水平で、太陽はいつも同じ方角にある。自転の軸の傾きと、ほかの惑星の方角は、日時から計算する
//  - 地球だけは、降りる場所が正午になるように回して見せる。軸の傾きは、その日の実際のもの
// ============================================================

const FARTHEST = 6000; // これより遠い天体は、見える大きさを変えずに、この距離に縮めて描く。星空の手前に収めるため
const LIT = 0.5;       // 着いたときに見る向き。太陽の方向からの角度(ラジアン)

const VIEW: Partial<Record<BodyKind, number>> = { earth: 3, saturn: 4.2, uranus: 4.3 }; // 見渡す距離(半径の倍率)。輪のある惑星では、輪まで見えるように

export interface Other {
  kind: PlanetKind;
  way: THREE.Vector3; // 向き
  au: number;         // 距離(天文単位)
}

export class Region {
  readonly group = new THREE.Group();
  readonly bodies: Body[] = [];
  readonly globes: MappedGlobe[] = [];
  readonly others: Other[];
  au = 1; // 太陽からの距離(天文単位)
  private readonly frame: Frame;
  private readonly tmp = new THREE.Vector3();
  private readonly here = new THREE.Vector3();
  private readonly noon = new THREE.Vector3();
  private readonly spun = new THREE.Quaternion();

  // sun は太陽の向きで、水平。earth は、雲と夜の光まで描いた地球。ほかの惑星では使わない
  constructor(readonly kind: PlanetKind, readonly sun: THREE.Vector3, private readonly earth: Globe, small: boolean) {
    this.frame = new Frame(kind, sun);
    for (const member of (kind === 'earth' ? ['earth', 'moon'] : [kind]) as BodyKind[]) {
      const globe = new MappedGlobe(member, small);
      this.globes.push(globe);
      this.group.add(globe.group);
      this.bodies.push({ name: BODIES[member].name, kind: member, pos: new THREE.Vector3(), radius: radiusOf(member), view: 4 * radiusOf(member) });
    }
    this.others = PLANETS.filter((other) => other !== kind).map((other) => ({ kind: other, way: new THREE.Vector3(), au: 0 }));
  }

  // 黄道の座標(星の位置)から、ここの座標への回転
  turning(out: THREE.Quaternion): THREE.Quaternion {
    return this.frame.turning(out);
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
    for (const other of this.others) {
      planetAt(other.kind, date, other.way).sub(this.here);
      other.au = other.way.length();
      frame.turn(other.way.divideScalar(other.au));
    }
    for (const [i, body] of this.bodies.entries()) {
      if (body.kind === 'moon') {
        frame.turn(moonAt(date, tmp).divideScalar(KM_PER_UNIT));
        const by = tmp.clone().sub(body.pos);
        body.pos.copy(tmp);
        moved?.('moon', by);
      }
      const { quaternion } = this.globes[i].group;
      if (body.kind === 'earth') quaternion.copy(this.lean(date)).multiply(this.spun.setFromAxisAngle(tmp.set(0, 1, 0), this.earth.spin.angle));
      else frame.orient(body.kind, date, quaternion);
    }
  }

  // 地球の軸を、その日の向きに傾ける。spin が0のとき、経度0度が正午になる
  private lean(date: number): THREE.Quaternion {
    const { noon, sun } = this;
    const pole = this.frame.turn(poleAt('earth', date, this.tmp));
    noon.copy(sun).addScaledVector(pole, -sun.dot(pole)).normalize();
    return this.earth.group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(noon, pole, new THREE.Vector3().crossVectors(noon, pole)));
  }

  // aspect は画面の横÷縦。天体や輪が画面に収まる距離も、ここで決める
  update(dt: number, eye: THREE.Vector3, tilt: number, aspect: number, views: Views): void {
    const side = Math.atan(Math.tan(tilt) * aspect);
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
    const out = this.sun.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), LIT).setY(0.22).normalize();
    if (kind !== 'saturn') return out;
    // 土星では、輪の日の当たる面が見える高さへ回る
    const pole = new THREE.Vector3(0, 1, 0).applyQuaternion(this.globes[0].group.quaternion);
    return out.addScaledVector(pole, 0.36 * Math.sign(this.sun.dot(pole)) - out.dot(pole)).normalize();
  }

  close(): void {
    for (const globe of this.globes) globe.close();
    this.group.removeFromParent();
  }
}
