import * as THREE from 'three';
import type { Body } from '../freeflight';
import { AU_KM, BODIES, KM_PER_UNIT, PLANETS, SYSTEMS, isMoon, isSatellite, radiusOf } from '../sky/bodies';
import type { BodyKind, PlanetKind } from '../sky/bodies';
import { Frame, orbitOf, planetAt, poleAt, satelliteAt } from '../sky/orbits';
import type { Spot, Views } from './charted';
import type { Globe } from './globe';
import { MappedGlobe } from './mapped';

// ============================================================
// 訪れている惑星と、その衛星のまわりの宇宙(FR-70、FR-78)。惑星が原点にあり、大きさも間の距離も実際と同じ縮尺(1単位 = 127.42km)
//  - 軌道面が水平で、太陽はいつも同じ方角にある。衛星の位置、自転の軸の傾き、ほかの惑星の方角は、日時から計算する
//  - 地球だけは、降りる場所が正午になるように回して見せる。軸の傾きは、その日の実際のもの
//  - 食も、そのまま起こる。惑星の影に入った衛星は暗くなり、衛星の影は惑星に落ちる
// ============================================================

const NEAREST = 6000; // 描ける範囲(単位)は、少なくともこれだけ。遠い衛星のある惑星では、その軌道の ROOM 倍まで広げる
const ROOM = 2.2;     // それより遠い天体は、見える大きさを変えずに、範囲の端に縮めて描く。星空の手前に収めるため
const LIT = 0.5;      // 着いたときに見る向き。太陽の方向からの角度(ラジアン)
const ASIDE = 0.5;    // 衛星に着いたときに、惑星が衛星の真後ろから、どれだけ横にずれて見えるか(ラジアン)
const FACED = 1.05;   // 昼の側が見えるように、太陽の方向から、これより離れない
const LEAST = 1.1;    // 遠くて小さい衛星も、これより小さな点にはしない(画素で測った半径)
const LOOK = 0.004;   // 見かけの半径(ラジアン)がこれを超えた衛星の、地図を取り寄せる
const SUN_KM = 695700; // 太陽の半径

const VIEW: Partial<Record<BodyKind, number>> = { earth: 3, saturn: 4.2, uranus: 4.3 }; // 見渡す距離(半径の倍率)。輪のある惑星では、輪まで見えるように
const UP = new THREE.Vector3(0, 1, 0);

export interface Other {
  kind: PlanetKind;
  way: THREE.Vector3; // 向き
  au: number;         // 距離(天文単位)
}

export class Region {
  readonly group = new THREE.Group();
  readonly bodies: Body[] = []; // 惑星、衛星の順
  readonly globes: MappedGlobe[] = [];
  readonly others: Other[];
  readonly depth: number; // 描ける範囲(単位)
  au = 1; // 太陽からの距離(天文単位)
  private readonly frame: Frame;
  private readonly tmp = new THREE.Vector3();
  private readonly here = new THREE.Vector3();
  private readonly noon = new THREE.Vector3();
  private readonly spun = new THREE.Quaternion();

  // sun は太陽の向きで、水平。earth は、雲と夜の光まで描いた地球。ほかの惑星では使わない
  constructor(readonly kind: PlanetKind, readonly sun: THREE.Vector3, private readonly earth: Globe, small: boolean) {
    this.frame = new Frame(kind, sun);
    this.depth = kind === 'earth' ? NEAREST : Math.max(NEAREST, ...SYSTEMS[kind].map((moon) => (ROOM * orbitOf(moon)) / KM_PER_UNIT));
    for (const member of [kind, ...SYSTEMS[kind]]) {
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

  // 着く前に、惑星と、行き先の衛星の地図を取り寄せる
  request(target: BodyKind): void {
    for (const globe of this.globes) if (globe.kind === this.kind || globe.kind === target) globe.request(false);
  }

  readyFor(target: BodyKind): boolean {
    return this.globes.every((globe) => globe.kind === 'earth' || globe.ready || (globe.kind !== this.kind && globe.kind !== target));
  }

  // 天体をその日時の位置と向きにする。衛星が動いた分だけ、moved(衛星, その動き) を呼ぶ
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
      if (isMoon(body.kind)) {
        frame.turn(satelliteAt(body.kind, date, tmp).divideScalar(KM_PER_UNIT));
        const by = tmp.clone().sub(body.pos);
        body.pos.copy(tmp);
        moved?.(body.kind, by);
      }
      this.globes[i].date = date;
      const { quaternion } = this.globes[i].group;
      if (body.kind === 'earth') quaternion.copy(this.lean(date)).multiply(this.spun.setFromAxisAngle(UP, this.earth.spin.angle));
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

  // この景色で、太陽が真上に来ている所
  noonOn(kind: BodyKind): Spot {
    const { x, y, z } = this.tmp.copy(this.sun).applyQuaternion(this.spun.copy(this.globe(kind)!.group.quaternion).invert());
    return { lat: THREE.MathUtils.radToDeg(Math.asin(y)), lon: THREE.MathUtils.radToDeg(Math.atan2(-z, x)) };
  }

  // 太陽の見かけの半径(ラジアン)
  private get sunSize(): number {
    return SUN_KM / (this.au * AU_KM);
  }

  // i 番目の天体に影を落とすかもしれない天体を、その天体に固定した座標で書き出す
  private shade(i: number): void {
    const { tmp, sun, bodies, globes, spun } = this;
    const [{ pos, radius }, { shades, group }] = [bodies[i], globes[i]];
    spun.copy(group.quaternion).invert();
    let n = 0;
    for (const body of bodies) {
      if (body === bodies[i] || n === shades.length) continue;
      const size = BODIES[body.kind].mean / KM_PER_UNIT / radius;
      tmp.copy(body.pos).sub(pos).divideScalar(radius);
      const along = tmp.dot(sun);
      if (along <= 0 || Math.sqrt(Math.max(0, tmp.lengthSq() - along * along)) > 1 + size + along * this.sunSize) continue;
      tmp.applyQuaternion(spun);
      shades[n++].set(tmp.x, tmp.y, tmp.z, size);
    }
    for (; n < shades.length; n++) shades[n].w = 0;
  }

  // 衛星が、惑星の影に入って、太陽の光がほとんど届いていないか(食)
  eclipsed(kind: BodyKind): boolean {
    if (!isMoon(kind)) return false;
    const { pos } = this.body(kind)!;
    const along = -pos.dot(this.sun);
    return along > 0 && Math.sqrt(Math.max(0, pos.lengthSq() - along * along)) < BODIES[this.kind].mean / KM_PER_UNIT - along * this.sunSize;
  }

  // tilt は画面の縦の視野の半分、aspect は画面の横÷縦、tall は画面の高さ(画素)。天体や輪が画面に収まる距離も、ここで決める
  update(dt: number, eye: THREE.Vector3, tilt: number, aspect: number, tall: number, views: Views): void {
    const side = Math.atan(Math.tan(tilt) * aspect);
    const zoom = tall / (2 * Math.tan(tilt)); // 画面の真ん中での、1ラジアンの長さ(px)
    const dot = LEAST / zoom;
    for (const [i, globe] of this.globes.entries()) {
      const body = this.bodies[i];
      body.view = Math.max(body.radius * (VIEW[body.kind] ?? 3.2), (1.12 * globe.reach) / Math.sin(side));
      const far = this.tmp.copy(body.pos).sub(eye).length();
      const near = Math.min(1, this.depth / far);
      globe.group.position.copy(eye).addScaledVector(this.tmp, near);
      globe.group.scale.setScalar(Math.max(body.radius, isSatellite(body.kind) ? dot * far : 0) * near);
      if (body.kind === 'earth') {
        const mapped = globe.layer !== 'look';
        this.earth.group.visible = !mapped;
        this.earth.group.position.copy(globe.group.position);
        this.earth.group.scale.setScalar(near);
        globe.bare = !mapped;
      }
      if (i && body.radius > LOOK * far) globe.request(false);
      this.shade(i);
      globe.update(dt, this.sun, eye, this.sunSize, views, tall * aspect, tall, zoom);
      if (body.kind === 'earth') this.earth.open(...globe.gap);
    }
  }

  // kind の天体だけを切り開いて、内部を見せる。切り口は、開くときに機体のいる側へ向け、turning なら向け続ける
  slice(kind: BodyKind | null, turning: boolean): void {
    for (const globe of this.globes) {
      if (globe.kind !== kind) globe.slice(null);
      else if (turning || !globe.facing) globe.slice(true);
    }
  }

  // 着いたときの、天体を見る向き(天体の中心から見た機体の向き)。昼の側を少し斜めから見る
  approach(kind: BodyKind): THREE.Vector3 {
    const { sun } = this;
    const out = sun.clone().applyAxisAngle(UP, LIT).setY(0.22).normalize();
    if (isSatellite(kind)) { // 衛星の向こうに惑星が見え、昼の側も見える所へ
      const away = this.body(kind)!.pos.clone().normalize();
      const [a, b] = [ASIDE, -ASIDE].map((turn) => away.clone().applyAxisAngle(UP, turn));
      const best = a.dot(sun) > b.dot(sun) ? a : b;
      const over = best.angleTo(sun) - FACED;
      return over > 0 ? best.applyAxisAngle(new THREE.Vector3().crossVectors(best, sun).normalize(), over) : best;
    }
    if (kind !== 'saturn') return out;
    // 土星では、輪の日の当たる面が見える高さへ回る
    const pole = UP.clone().applyQuaternion(this.globes[0].group.quaternion);
    return out.addScaledVector(pole, 0.36 * Math.sign(sun.dot(pole)) - out.dot(pole)).normalize();
  }

  close(): void {
    for (const globe of this.globes) globe.close();
    this.group.removeFromParent();
  }
}
