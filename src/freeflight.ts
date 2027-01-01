import * as THREE from 'three';
import type { Landmark, Pose, Surface } from './world/surface';
import { setFov } from './rail';
import type { BodyKind } from './sky/bodies';

// ============================================================
// フリーフライト(FR-20〜23): 惑星と衛星のまわりと、地表を自由に移動する操縦モード。惑星から惑星へは、main.ts のワープで移る
//  - 水平を保つ yaw/pitch 操縦(NFR-32: 視界の傾きを出さない)
//  - 慣性つきだが減衰が効く「扱いやすい」宇宙船モデル
//  - 目印クリックで自動接近(FR-21)。天体に近いほどゆっくり飛び、表面をよく見られるようにする。名前で選んだ星へは、向きだけを変える(FR-77)
//  - 地表では地形クリアランスで地面にめり込まない。地球の海では水面を抜けてもぐれる(FR-27)
//  - 街では、建物の間でも避けられるよう、低いほどゆっくり飛ぶ(FR-28)
//  - 実際の地形(FR-74)では、昇るほど速く飛び、広い地形を見て回れる
// ============================================================

const UP = new THREE.Vector3(0, 1, 0);
const MAX_PITCH = 1.55; // ±約89°。真上や真下の近くにある星や地面にも、照準を合わせられる

export interface Body {
  name: string;
  kind: BodyKind;
  pos: THREE.Vector3; // 衛星は動くので、値が変わる
  radius: number;
  view: number;       // 見渡すために止まる距離(中心から)
}

const SURFACE_CLEARANCE = 10; // 地面からの最低クリアランス
const SEABED_CLEARANCE = 4;   // 水の中では見通しが短いので、海底の近くまで寄れるようにする
const BODY_CLEARANCE = 1.12; // 宇宙で天体にめり込まない最短距離(半径比。大気の表示より外側)
const DETOUR = 1.7;          // 自動操縦で、天体の裏へ回り込むときに離れる距離(半径比)
const CRUISE = 760;          // 宇宙での最高速(u/s)。ブーストでは2.5倍
const SLOWEST = 14;          // 天体のすぐそばでも出せる速さ(u/s)。小さな衛星では、半径の1.1倍
const FAR = 3200;            // 自動操縦で、残りがこれより長いときは、もっと速く飛ぶ
const WIDE_EASE = 600;       // 広い地表で、ふだんの速さになる高さ。その2倍の高さなら、2倍の速さで飛ぶ

export const TOOL_RANGE = 2.2; // この距離(見渡す距離の倍率)まで近づくと、その天体の地図の道具が使え、衛星なら一緒に動く

export interface FlightTelemetry {
  speed: number;        // u/s
  pace: number;         // その場で出せる最高速に対する、速さの割合(0..1)
  thrust: number;       // エンジンの噴かし具合(0..1)
  boosting: boolean;
  body: Body;           // いま見ている天体(地表ではその天体)
  bodyDist: number;     // 表面までの距離
  approaching: string | null; // 自動操縦の行き先
  altitude: number;     // 地表での対地高度。海の上では海面からの高さ
  depth: number;        // 水の深さ。水の中にいなければ0
}

// 自動操縦: pos から stop の距離まで近づく
interface Approach {
  name: string;
  pos: THREE.Vector3;
  look: THREE.Vector3 | null; // 着くころに向きを変えて見る場所。null なら、進む先を見たまま
  gaze?: THREE.Vector3; // 動かずに、この向きを向くだけのとき
  rides?: BodyKind; // pos と look が、どの天体と一緒に動くか。動かさなくてよければ省く
  top?: number;  // 宇宙での最高速
  stop: number;
  gain: number;  // 残り距離に対する速度の比。大きいほど急に近づく
  accel: number;
  brake: number;
}

export class FreeFlight {
  readonly pos = new THREE.Vector3();
  bodies: Body[] = []; // いまいる宇宙にある天体
  widen = 0;           // ワープの間に、視野を広げる角度(度)
  private readonly vel = new THREE.Vector3();
  private yaw = 0;
  private pitch = 0;
  surface: Surface | null = null;

  // 入力状態
  private readonly keys = new Set<string>();
  private readonly stick = new THREE.Vector2();
  private approach: Approach | null = null;
  private thrust = 0;
  private altitude = 0; // 前のコマでの、対地高度
  gap = 0;              // 宇宙での、いちばん近い天体の表面までの距離
  private slow = SLOWEST; // その天体のそばで出せる速さ

  // 作業用
  private readonly quat = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly fwd = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly accel = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly tmp = new THREE.Vector3();
  private readonly ahead = new THREE.Vector3();
  private readonly seen = new THREE.Vector3();
  private fov = 62;

  // speed は機首方向の初速(負なら後退)
  reset(pose: Pose, surface: Surface | null, speed = 0): void {
    this.pos.copy(pose.pos);
    this.surface = surface;
    this.approach = null;
    this.aimAt(this.sight(pose.look));
    this.orientation(this.quat);
    this.vel.set(0, 0, -speed).applyQuaternion(this.quat);
  }

  // way の向きを向く
  face(way: THREE.Vector3): void {
    this.aimAt(this.tmp.copy(this.pos).add(way));
  }

  // 現在位置から target を向く yaw/pitch を即時セット
  private aimAt(target: THREE.Vector3): void {
    this.m.lookAt(this.pos, target, UP);
    this.quat.setFromRotationMatrix(this.m);
    this.euler.setFromQuaternion(this.quat, 'YXZ');
    this.yaw = this.euler.y;
    this.pitch = THREE.MathUtils.clamp(this.euler.x, -MAX_PITCH, MAX_PITCH);
  }

  // 見る物の、実際に見える位置。広い地表では、天体の丸みで沈む
  private sight(look: THREE.Vector3): THREE.Vector3 {
    return this.surface?.drawn?.(look, this.pos, this.seen) ?? look;
  }

  setKey(code: string, down: boolean): void {
    if (down) {
      // 操縦入力があれば自動接近を解除(接近完了の減速中を除く)
      if (MOVE_KEYS.has(code)) this.approach = null;
      this.keys.add(code);
    } else {
      this.keys.delete(code);
    }
  }

  clearKeys(): void {
    this.keys.clear();
  }

  // 画面の丸を倒した向きへ動く。x は右、y は前が正で、長さは0..1
  setStick(x: number, y: number): void {
    if (x !== 0 || y !== 0) this.approach = null;
    this.stick.set(x, y);
  }

  addLook(dx: number, dy: number): void {
    this.approach = null;
    this.yaw -= dx * 0.0022;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.0022, -MAX_PITCH, MAX_PITCH);
  }

  requestApproach({ name, pos, view }: Body): void {
    this.approach = { name, pos, look: null, stop: view, gain: 1.4, accel: 320, brake: 1500 };
  }

  // 遠くの way の向きへ、速度を上げていく。ワープに入る前の動き
  headFor(name: string, way: THREE.Vector3): void {
    this.approach = { name, pos: way.clone().multiplyScalar(1e6).add(this.pos), look: null, top: 620, stop: 0, gain: 1.4, accel: 320, brake: 1500 };
  }

  // 天体 kind が by だけ動いた。自動操縦の行き先を一緒に動かし、along なら、機体も一緒に動く
  carry(kind: BodyKind, by: THREE.Vector3, along: boolean): void {
    if (along) this.pos.add(by);
    if (this.approach?.rides !== kind) return;
    this.approach.pos.add(by);
    this.approach.look?.add(by);
  }

  // 天体 kind の近くの、決まった位置へ向かい、着いたら look を見る
  hover(name: string, { pos, look }: Pose, kind: BodyKind): void {
    this.approach = { name, pos, look, rides: kind, stop: 0, gain: 1.4, accel: 320, brake: 1500 };
  }

  // 止まって、way の向きを向く
  gaze(name: string, way: THREE.Vector3): void {
    this.approach = { name, pos: this.pos.clone(), look: null, gaze: way.clone(), stop: 0, gain: 0, accel: 0, brake: 0 };
  }

  get gazing(): boolean {
    return this.approach?.gaze !== undefined;
  }

  // 地表の見どころへ飛ぶ
  visit({ name, pos, from }: Landmark): void {
    this.approach = { name, pos: from, look: pos, stop: 0, gain: this.surface?.cruise || this.surface?.wide ? 0.6 : 0.9, accel: 110, brake: 260 };
  }

  // 降下の暗転に入るとき、天体へ飛び込む
  dive({ name, pos, radius }: Body): void {
    this.approach = { name, pos, look: null, stop: radius * BODY_CLEARANCE, gain: 4, accel: 900, brake: 1500 };
  }

  // 離脱の暗転に入るとき、地表から跳ね上がる
  climb(): void {
    this.vel.y = Math.max(this.vel.y, this.surface?.wide ? 320 * this.ease : 320);
  }

  private get submerged(): boolean {
    return this.surface !== null && this.surface.sea && this.pos.y < 0;
  }

  get approaching(): string | null {
    return this.approach?.name ?? null;
  }

  // 速さと加速の加減。街では、地面に近いほど小さくする。広い地表では、昇るほど大きくする
  private get ease(): number {
    if (this.surface?.wide) return Math.max((this.surface.room?.(this.pos) ?? this.altitude) / WIDE_EASE, 0.35);
    return this.surface?.cruise ? THREE.MathUtils.clamp(this.altitude / 260, 0.35, 1) : 1;
  }

  // 宇宙での速さの加減。天体に近いほど小さくする
  private get reach(): number {
    return Math.min(1, Math.max(this.slow, 1.8 * this.gap) / CRUISE);
  }

  private topSpeed(boosting: boolean): number {
    if (this.submerged) return boosting ? 110 : 46;
    if (this.surface) return (boosting ? 520 : 240) * this.ease;
    return CRUISE * this.reach * (boosting ? 2.5 : 1);
  }

  private nearestBody(): { body: Body; dist: number } {
    let best = this.bodies[0];
    let bestD = Infinity;
    for (const b of this.bodies) {
      const d = this.pos.distanceTo(b.pos) - b.radius;
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return { body: best, dist: Math.max(0, bestD) };
  }

  // いま見ている天体。見渡せる所にいる天体のうち、表面がいちばん近いもの。どこにもいなければ、大きさの割に近いもの
  private current(): Body {
    const cost = ({ pos, radius, view }: Body) => {
      const far = this.pos.distanceTo(pos);
      return far < TOOL_RANGE * view ? far - radius - 1e9 : far / view;
    };
    return this.bodies.reduce((best, body) => (cost(body) < cost(best) ? body : best));
  }

  // camera を駆動して毎フレームのテレメトリを返す
  update(dt: number, camera: THREE.PerspectiveCamera, comfort: boolean): FlightTelemetry {
    const boosting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    if (this.surface) this.gap = 0;
    else {
      const { body, dist } = this.nearestBody();
      [this.gap, this.slow] = [dist, Math.min(SLOWEST, 1.1 * body.radius)];
    }
    if (this.approach) this.steerToward(this.approach, dt);
    else this.steerByKeys(dt, boosting);
    const before = this.pos.y;
    this.pos.addScaledVector(this.vel, dt);

    this.altitude = this.surface ? this.skimGround(this.surface, dt) : 0;
    if (!this.surface) this.keepOutsideBodies();
    const depth = this.submerged ? -this.pos.y : 0;

    // --- カメラ姿勢 ---
    this.orientation(camera.quaternion);
    camera.position.copy(this.pos);

    // 地面に支えられて下がれない間は、下向きの速さを数えない
    const { x, y, z } = this.vel;
    const speed = Math.hypot(x, this.surface && y < 0 && dt > 0 ? THREE.MathUtils.clamp((this.pos.y - before) / dt, y, 0) : y, z);

    // 速度に応じた軽いFOVキック(快適モードで減衰: NFR-33)
    const ref = this.surface ? 260 * (this.surface.wide ? this.ease : 1) : 820;
    const targetFov = 62 + (Math.min(10, (speed / ref) * 10) + this.widen) * (comfort ? 0.4 : 1);
    this.fov += (targetFov - this.fov) * Math.min(1, dt * 4);
    setFov(camera, this.fov);

    const { surface } = this;
    const body = surface ? this.bodies.find(({ kind }) => kind === surface.kind)! : this.current();
    return {
      speed,
      pace: Math.min(1, speed / this.topSpeed(true)),
      thrust: this.thrust,
      boosting,
      body,
      bodyDist: surface ? 0 : Math.max(0, this.pos.distanceTo(body.pos) - body.radius),
      approaching: this.approaching,
      altitude: this.altitude,
      depth,
    };
  }

  // 自動接近(FR-21)。速度を残り距離に比例させるので、行き過ぎずに止まる
  private steerToward(ap: Approach, dt: number): void {
    const { surface } = this;
    if (ap.gaze) {
      this.thrust = 0;
      this.vel.multiplyScalar(Math.exp(-1.6 * dt));
      if (this.aimTowardEased(this.ahead.copy(this.pos).addScaledVector(ap.gaze, 1e4), dt, 2.4) < 0.002) this.approach = null;
      return;
    }
    const dir = this.tmp.copy(ap.pos).sub(this.pos);
    surface?.wrap(dir); // 同じ地形が繰り返す地表では、近い方へ向かう
    let left = dir.length() - ap.stop;
    const across = Math.hypot(dir.x, dir.z);
    const swift = surface?.wide ? this.ease : 1;
    if (surface?.cruise) {
      // 街では、建物の上まで昇ってから向かい、近づいたら降りる。広い地表では、遠いほど高く昇って急ぐ
      const over = surface.wide ? THREE.MathUtils.clamp(0.12 * across, surface.cruise, 0.4 * surface.ceiling) : surface.cruise;
      const high = Math.max(ap.pos.y, surface.heightAt(this.pos.x, this.pos.z) + over);
      const near = Math.min(1, (surface.wide ? over : 300) / across);
      dir.set(dir.x * near, Math.min(high, ap.pos.y + 0.5 * Math.max(0, across - 200)) - this.pos.y, dir.z * near);
    } else if (!surface) this.detour(dir);
    const depth = surface?.sea ? -ap.pos.y : 0;
    if (this.pos.y > 0 && depth > 0 && across > depth) {
      // 水の中では速度が出ないので、目標まで斜め45°で潜れる所まで、空を行く
      const rest = depth / across;
      dir.set(dir.x * (1 - rest), -this.pos.y, dir.z * (1 - rest));
      left = dir.length() + depth * Math.SQRT2;
    }
    const ahead = this.ahead.copy(this.pos).add(dir);
    if (surface?.cruise) ahead.y -= 0.65 * dir.y; // 昇り降りの間も、行く手の街を見せる
    if (ap.look) {
      const wide = surface?.wide ? ap.look.distanceTo(ap.pos) : 0;
      const turn = 1 - (wide ? THREE.MathUtils.smoothstep(left, 0.15 * wide, 1.3 * wide)
        : surface?.cruise ? THREE.MathUtils.smoothstep(left, 100, 800) : THREE.MathUtils.smoothstep(left, 40, 260));
      ahead.addScaledVector(this.sight(ap.look), turn).addScaledVector(ap.pos, -turn);
    }
    const off = this.aimTowardEased(ahead, dt, 2.4);
    dir.normalize();
    const now = this.vel.dot(dir);
    const goal = THREE.MathUtils.clamp(left * ap.gain, 0, this.submerged ? 95 : !surface ? ap.top ?? 620 + 0.1 * Math.max(0, left - FAR) : surface.cruise || surface.wide ? 420 * this.ease : 240);
    const rush = surface || ap.top ? swift : Math.max(1, left / (2 * FAR)); // 遠くの衛星へは、速く飛び出す
    const next = now + THREE.MathUtils.clamp(goal - now, -ap.brake * swift * dt, ap.accel * rush * dt);
    this.thrust = goal > now ? 0.6 : 0.15;
    // 目標方向の成分だけを置き換え、横ずれは減衰させる
    this.vel.addScaledVector(dir, -now).multiplyScalar(Math.exp(-3 * dt)).addScaledVector(dir, next);
    // 宇宙から見下ろすときは、照準の先が選んだ場所に合うよう、見ている物までの距離の1/1000に近づくまで続け、最後にぴったり合わせる
    const fine = !surface && ap.look !== null;
    const near = surface ? Math.max(2, surface.wide && ap.look ? 0.002 * ap.look.distanceTo(ap.pos) : 0) : Math.min(0.4, ap.look ? 0.001 * ap.look.distanceTo(ap.pos) : 0.004 * ap.pos.distanceTo(this.pos));
    if (left >= near || off >= (surface ? 0.02 : fine ? 0.001 : 0.004)) return;
    if (ap.look && fine) {
      this.pos.copy(ap.pos);
      this.vel.set(0, 0, 0);
      this.aimAt(ap.look);
    }
    this.approach = null;
  }

  // 行く手を天体がふさいでいたら、その縁の外を回る向きに変える
  private detour(dir: THREE.Vector3): void {
    for (const { pos, radius } of this.bodies) {
      const { ahead } = this;
      const along = THREE.MathUtils.clamp(ahead.copy(pos).sub(this.pos).dot(dir) / dir.lengthSq(), 0, 1);
      const out = ahead.copy(this.pos).addScaledVector(dir, along).sub(pos); // 天体の中心から、行く手のいちばん近い所へ
      const short = DETOUR * radius - out.length();
      if (along === 0 || along === 1 || short <= 0) continue;
      if (out.length() < 0.02 * radius) out.set(0, 1, 0);
      dir.multiplyScalar(along).addScaledVector(out.normalize(), short);
      return;
    }
  }

  private steerByKeys(dt: number, boosting: boolean): void {
    this.orientation(this.quat);
    this.fwd.set(0, 0, -1).applyQuaternion(this.quat);
    this.right.set(1, 0, 0).applyQuaternion(this.quat);
    this.accel.set(0, 0, 0);
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) this.accel.add(this.fwd);
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) this.accel.sub(this.fwd);
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) this.accel.add(this.right);
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) this.accel.sub(this.right);
    if (this.keys.has('KeyR') || this.keys.has('Space')) this.accel.add(UP);
    if (this.keys.has('KeyF')) this.accel.sub(UP);
    // 丸だけで動くときは、浅く倒すほど弱く噴かす。キーやボタンは、いつも全力で噴かす
    const keyed = this.accel.lengthSq() > 0;
    this.accel.addScaledVector(this.fwd, this.stick.y).addScaledVector(this.right, this.stick.x);
    const push = keyed ? 1 : Math.min(1, this.accel.length());
    const wet = this.submerged;
    this.thrust = push * (boosting ? 1 : 0.55);
    if (this.accel.lengthSq() > 0) {
      const thrust = wet ? 70 : this.surface ? 150 * this.ease : 520 * this.reach; // 加速度の基準(u/s^2相当)
      this.vel.addScaledVector(this.accel.normalize(), thrust * push * (boosting ? 3.2 : 1) * dt);
    }
    // 減衰(手を離すと滑らかに停止)+ ブレーキ(B)
    this.vel.multiplyScalar(Math.pow(this.keys.has('KeyB') ? 0.015 : wet ? 0.22 : 0.46, dt));
    // 速度上限。空から飛び込んだ勢いは、水の抵抗でなめらかに落とす
    const maxV = this.topSpeed(boosting);
    const over = this.vel.length() - maxV;
    if (over > 0) this.vel.setLength(wet ? maxV + over * Math.exp(-3.5 * dt) : maxV);
  }

  // 地形に沿って飛ぶ。少し先の地面も見て早めに浮き上がり、起伏を拾った細かな揺れを抑える。戻り値は対地高度(海の上では海面からの高さ)
  private skimGround(surface: Surface, dt: number): number {
    surface.wrap(this.pos);
    const { pos, vel, tmp } = this;
    tmp.copy(pos);
    surface.keepOffWalls(pos);
    if (!tmp.equals(pos)) {
      tmp.sub(pos).normalize(); // 壁へ向かう速度を消し、壁に沿って滑らせる
      vel.addScaledVector(tmp, -Math.max(0, vel.dot(tmp)));
    }
    const land = surface.heightAt(pos.x, pos.z);
    const ground = surface.heightAt(pos.x, pos.z, pos.y); // 屋根の上では、屋根の高さ
    let rise = ground;
    tmp.copy(pos);
    for (const step of [0.12, 0.13, 0.15]) { // 0.4秒先まで。壁があれば、機体と同じくその手前で止める
      tmp.addScaledVector(vel, step);
      tmp.y = Math.min(tmp.y, pos.y); // 上昇中でも、壁を越えるまでは壁の内側として扱う
      surface.keepOffWalls(tmp);
      rise = Math.max(rise, surface.heightAt(tmp.x, tmp.z, tmp.y));
    }
    const gap = surface.sea
      ? THREE.MathUtils.lerp(SEABED_CLEARANCE, SURFACE_CLEARANCE, THREE.MathUtils.clamp(pos.y / SURFACE_CLEARANCE, 0, 1))
      : surface.clearance?.(pos.x, pos.z) ?? SURFACE_CLEARANCE;
    const lift = rise + gap - pos.y;
    if (lift > 0) {
      pos.y += lift * Math.min(1, dt * 7);
      if (vel.y < 0) vel.y *= Math.exp(-7 * dt);
    }
    const floor = ground + gap * 0.5;
    if (pos.y < floor) {
      pos.y = floor;
      if (vel.y < 0) vel.y = 0;
    }
    return pos.y - (surface.sea ? Math.max(land, 0) : land);
  }

  // 天体を突き抜けないよう、表面の少し外で受け止めて滑らせる
  private keepOutsideBodies(): void {
    for (const b of this.bodies) {
      const out = this.tmp.copy(this.pos).sub(b.pos);
      const min = b.radius * BODY_CLEARANCE;
      if (out.lengthSq() >= min * min) continue;
      out.normalize();
      this.pos.copy(b.pos).addScaledVector(out, min);
      this.vel.addScaledVector(out, -Math.min(0, this.vel.dot(out)));
    }
  }

  private orientation(out: THREE.Quaternion): void {
    this.euler.set(this.pitch, this.yaw, 0, 'YXZ');
    out.setFromEuler(this.euler);
  }

  // target 方向の yaw/pitch へイージング(自動接近の操舵)。戻り値は、残りの角度(ラジアン)
  private aimTowardEased(target: THREE.Vector3, dt: number, rate: number): number {
    this.m.lookAt(this.pos, target, UP);
    this.quat.setFromRotationMatrix(this.m);
    this.euler.setFromQuaternion(this.quat, 'YXZ');
    const k = Math.min(1, dt * rate);
    // yaw は最短角で補間
    let dYaw = this.euler.y - this.yaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    const dPitch = THREE.MathUtils.clamp(this.euler.x, -MAX_PITCH, MAX_PITCH) - this.pitch;
    this.yaw += dYaw * k;
    this.pitch += dPitch * k;
    return Math.abs(dYaw) + Math.abs(dPitch);
  }
}

const MOVE_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR', 'KeyF', 'KeyB', 'Space',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);

// 天体を見下ろす軌道上の位置。towards は、天体の中心から見た向き。省くと、昼の側になる
export function orbitSpawn({ pos, radius }: Body, towards?: THREE.Vector3): Pose {
  const out = towards ? towards.clone().multiplyScalar(3) : new THREE.Vector3(2.6, 1.4, 3.4);
  return { pos: out.multiplyScalar(radius).add(pos), look: pos.clone() };
}
