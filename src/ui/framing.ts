import * as THREE from 'three';
import type { Pose } from '../world/surface';

// 画面の、欄に隠れない所の、真ん中と大きさ(px)
export interface Room { x: number; y: number; w: number; h: number }

// 画面に入れる点の並び
export interface Target {
  eye: THREE.PerspectiveCamera; // 止まっているときの視野のカメラ
  wide: number; // 画面の大きさ(px)
  high: number;
  count: number;
  most: number; // 真ん中の点から離れてよい距離
  find(i: number, eye: THREE.Vector3, out: THREE.Vector3): number; // i 番目の点の位置。戻り値は、eye から見た面の向きで、0以下なら丸みの向こう
}

// pose.look のまわりに並ぶ点が、rooms のどれかにすっぽり入るように、pose の位置と向きを直す
export function reframe(pose: Pose, rooms: readonly Room[], { eye, wide, high, count, most, find }: Target): void {
  const middle = pose.look.clone();
  const long = high / (2 * Math.tan(THREE.MathUtils.degToRad(eye.fov / 2))); // 焦点距離(px)
  const [point, way] = [new THREE.Vector3(), new THREE.Vector3()];
  const fits = rooms.map((room) => {
    const [pos, look] = [pose.pos.clone(), middle.clone()];
    let { x, y } = room; // 真ん中の点を写す所(px)
    for (let i = 0; i < 16; i++) {
      const [u, v] = [(x - wide / 2) / long, (high / 2 - y) / long];
      const [lean, rise] = [Math.hypot(1, u, v) / Math.hypot(1, v), Math.atan(v)];
      const far = way.copy(middle).sub(pos).length();
      way.divideScalar(far);
      // 機体は左右に傾かないので、真上や真下に近い向きの所は、画面の真ん中から離しては写せない。そのときは、斜めから見る所へ回る
      const sign = Math.sign(way.y);
      const limit = Math.sin(Math.min(1.37, 1.5 + sign * rise)) / lean;
      if (sign * way.y > limit) {
        way.multiplyScalar(Math.sqrt((1 - limit * limit) / (1 - way.y * way.y))).setY(sign * limit);
        pos.copy(middle).addScaledVector(way, -far);
      }
      // 上下の角度を先に決めて、左右の角度を合わせる
      const tilt = Math.asin(way.y * lean) - rise;
      const turn = Math.atan2(-way.x, -way.z) + Math.atan2(u, Math.cos(tilt) - v * Math.sin(tilt));
      look.set(-Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), -Math.cos(turn) * Math.cos(tilt)).multiplyScalar(far).add(pos);
      eye.position.copy(pos);
      eye.lookAt(look);
      eye.updateMatrixWorld();
      // 画面の上で、点の並びを囲む四角
      let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
      let back = 1;
      for (let j = 0; j < count; j++) {
        if (find(j, pos, point) < 0.1) back = 1.1; // 丸みの向こうに隠れる所があれば、もっと離れる
        point.project(eye);
        const [px, py] = [(0.5 + 0.5 * point.x) * wide, (0.5 - 0.5 * point.y) * high];
        [left, top, right, bottom] = [Math.min(left, px), Math.min(top, py), Math.max(right, px), Math.max(bottom, py)];
      }
      back = Math.min(Math.max(back, (right - left) / room.w, (bottom - top) / room.h), most / far);
      for (const end of [pos, look]) end.sub(middle).multiplyScalar(back).add(middle);
      [x, y] = [x + room.x - (left + right) / 2, y + room.y - (top + bottom) / 2];
    }
    return { pos, look };
  });
  const near = fits.reduce((a, b) => (b.pos.distanceTo(middle) < 0.99 * a.pos.distanceTo(middle) ? b : a));
  pose.pos.copy(near.pos);
  pose.look.copy(near.look);
}
