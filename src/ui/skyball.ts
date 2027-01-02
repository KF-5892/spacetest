import * as THREE from 'three';
import { BODIES } from '../sky/bodies';
import { figureOf } from '../sky/geodesy';
import { attitude } from '../sky/orbits';
import { apparent } from '../sky/seen';
import type { Seen } from '../sky/seen';
import { mapUrl } from '../world/mapped';
import { Field, RAD } from './skyparts';

// ============================================================
// 地球から望遠鏡で見た、惑星と月の円盤(FR-88)。光が出たときの向きと、太陽の当たり方のとおりに、実際の地図を球に写す。
// 天の北を上、東を左にする。形は、つぶれた球。土星には輪と、そのつくる影を描く
// ============================================================

const { PI, abs, asin, atan2, exp, hypot, max, min, sqrt } = Math;

interface Level {
  wide: number;
  tall: number;
  data: Uint8ClampedArray;
}
// 地図。小さな円盤には、縮めたものを使う
export interface Skin {
  levels: Level[];
  ring: { inner: number; outer: number; sums: Float64Array[] } | null; // 半径は、赤道の半径を1とする。sums は、色(赤・緑・青)と濃さの、内側からの合計
}
const RING = { inner: 74000, outer: 141000, long: 670 }; // saturn-rings.png の、内側と外側の端(km)と、画素の数
const CLOUD = [226, 212, 172]; // 金星の、雲の色。模様は、目に見える光ではほとんど分からない
const GAIN: Record<Seen, number> = { moon: 1.15, mercury: 1.25, venus: 1, mars: 1.15, jupiter: 1.1, saturn: 1.2, uranus: 1.1, neptune: 1.25 }; // 見やすい明るさにする倍率

async function picture(name: string, wide: number, tall: number): Promise<CanvasImageSource & { width: number; height: number }> {
  const reply = await fetch(mapUrl(name));
  if (!reply.ok) throw new Error(`${name}: ${reply.status}`);
  return createImageBitmap(await reply.blob(), wide ? { resizeWidth: wide, resizeHeight: tall, resizeQuality: 'high' } : {});
}
function pixels(image: CanvasImageSource, wide: number, tall: number): Uint8ClampedArray {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [wide, tall];
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.imageSmoothingQuality = 'high';
  c.drawImage(image, 0, 0, wide, tall);
  return c.getImageData(0, 0, wide, tall).data;
}

const skins = new Map<Seen, Promise<Skin>>();
// fine でなければ、半分の細かさの地図を使う
export function loadSkin(kind: Seen, fine: boolean): Promise<Skin> {
  let skin = skins.get(kind);
  if (!skin) {
    skin = (async () => {
      const levels: Level[] = [];
      if (kind !== 'venus') {
        const image = await picture(`${kind}-small.webp`, 0, 0);
        for (let wide = min(image.width, fine ? 2048 : 1024); wide >= 64; wide /= 4) levels.push({ wide, tall: wide / 2, data: pixels(image, wide, wide / 2) });
      }
      if (kind !== 'saturn') return { levels, ring: null };
      const strip = pixels(await picture('saturn-rings.png', 0, 0), RING.long, 2);
      const sums = [0, 1, 2, 3].map((n) => {
        const sum = new Float64Array(RING.long + 1);
        for (let i = 0; i < RING.long; i++) {
          const veil = strip[4 * (RING.long + i)] / 255;
          sum[i + 1] = sum[i] + veil * (n < 3 ? strip[4 * i + n] : 1);
        }
        return sum;
      });
      const { equator } = BODIES.saturn;
      return { levels, ring: { inner: RING.inner / equator, outer: RING.outer / equator, sums } };
    })();
    skin.catch(() => skins.delete(kind)); // 次に使うときに、もう一度取り寄せる
    skins.set(kind, skin);
  }
  return skin;
}

// その日時の、天体に固定した座標での向き。北極が y、経度0度が x、東経90度が −z
export interface Pose {
  kind: Seen;
  right: THREE.Vector3; // 図の右(空での西)
  up: THREE.Vector3;    // 図の上(天の北)
  ahead: THREE.Vector3; // 地球から天体への向き
  sun: THREE.Vector3;   // 天体から太陽への向き
  lat: number;          // 円盤の真ん中の、緯度と経度(度)
  lon: number;
  tilt: number;         // 北極の向き。図の上から、左(東)へ回る角度(度)
}
export function poseOf(kind: Seen, date: number): Pose {
  const { way, at, left } = apparent(kind, date);
  const { east, up } = new Field(way, 1);
  const turn = attitude(kind, left, new THREE.Quaternion());
  const pole = new THREE.Vector3(0, 1, 0).applyQuaternion(turn);
  const back = turn.clone().invert();
  const [right, upward, ahead, sun] = [east.clone().negate(), up.clone(), way.clone(), at.clone().negate().normalize()].map((v) => v.applyQuaternion(back));
  const { lat, lon } = figureOf(kind).spot(centreOf(kind, ahead));
  return { kind, right, up: upward, ahead, sun, lat, lon, tilt: atan2(pole.dot(east), pole.dot(up)) / RAD };
}
// 円盤の真ん中の、表面の位置。赤道の半径を1とする
function centreOf(kind: Seen, ahead: THREE.Vector3): THREE.Vector3 {
  const flat = BODIES[kind].polar / BODIES[kind].equator;
  return ahead.clone().multiplyScalar(-1 / hypot(ahead.x, ahead.y / flat, ahead.z));
}

// 円盤の縁の、楕円の半径。赤道の半径を1とする。つぶれて見えるのは、自転の軸の向き
export function outlineOf({ kind, ahead }: Pose): number {
  const flat = BODIES[kind].polar / BODIES[kind].equator;
  return hypot(flat * sqrt(1 - ahead.y ** 2), ahead.y);
}

// size × size の画素に描く。radius は赤道の半径(px)。spin は、経度をずらす角度(度)。自転の向きを止めて見せるときに使う
export function paint(size: number, radius: number, pose: Pose, skin: Skin, spin = 0): ImageData {
  const image = new ImageData(size, size);
  const out = image.data;
  const { kind, right, up, ahead: d, sun } = pose;
  const { levels, ring } = skin;
  const flat = BODIES[kind].polar / BODIES[kind].equator;
  const { graphic } = figureOf(kind);
  const gain = GAIN[kind];
  const rough = kind === 'moon' || kind === 'mercury';
  const level = levels.find((_, i) => i === levels.length - 1 || levels[i + 1].wide < 2 * PI * radius * 0.8);
  const [dx, dy, dz] = [d.x, d.y / flat, d.z];
  const a = dx * dx + dy * dy + dz * dz;
  const [sx, sy, sz] = [sun.x, sun.y / flat, sun.z];
  const sa = sx * sx + sy * sy + sz * sz;
  const soft = radius / (2 * a); // 縁の、判別式から画素への倍率
  const turn = (spin * RAD) / (2 * PI);
  const open = max(abs(d.y), 0.02);
  // 輪の面での、1画素の動き
  const [ux, uz, vx, vz] = [right.x - (d.x * right.y) / d.y, right.z - (d.z * right.y) / d.y, up.x - (d.x * up.y) / d.y, up.z - (d.z * up.y) / d.y].map((n) => n / radius);
  const color = [0, 0, 0];
  for (let j = 0, k = 0; j < size; j++) {
    const v = (size / 2 - j - 0.5) / radius;
    for (let i = 0; i < size; i++, k += 4) {
      const u = (i + 0.5 - size / 2) / radius;
      const [x, y, z] = [right.x * u + up.x * v, right.y * u + up.y * v, right.z * u + up.z * v];
      const b = x * dx + (y / flat) * dy + z * dz;
      const gap = b * b - a * (x * x + (y / flat) ** 2 + z * z - 1);
      let cover = min(1, max(0, gap * soft + 0.5)); // 縁は、画素の中でおおう割合でぼかす
      const t = (-b - sqrt(max(0, gap))) / a;
      if (cover > 0) {
        const [px, py, pz] = [x + t * d.x, y + t * d.y, z + t * d.z];
        const ny = py / (flat * flat);
        const size1 = 1 / hypot(px, ny, pz);
        const lit = (px * sun.x + ny * sun.y + pz * sun.z) * size1;
        const facing = max(0.05, -(px * d.x + ny * d.y + pz * d.z) * size1);
        if (level) {
          const { wide, tall, data } = level;
          const lat = graphic ? asin(min(1, max(-1, ny * size1))) : atan2(py, hypot(px, pz));
          const mx = (((atan2(-pz, px) / (2 * PI) + 0.5 + turn) % 1) + 1) % 1 * wide - 0.5;
          const my = min(tall - 1.001, max(0, (0.5 - lat / PI) * tall - 0.5));
          const [x0, y0] = [Math.floor(mx), Math.floor(my)];
          const [fx, fy] = [mx - x0, my - y0];
          const [c0, c1, r0, r1] = [(x0 + wide) % wide, (x0 + 1) % wide, y0 * wide, (y0 + 1) * wide];
          for (let n = 0; n < 3; n++) {
            const at = (c: number, r: number) => data[4 * (r + c) + n];
            color[n] = ((at(c0, r0) * (1 - fx) + at(c1, r0) * fx) * (1 - fy) + (at(c0, r1) * (1 - fx) + at(c1, r1) * fx) * fy) * gain;
          }
        } else for (let n = 0; n < 3; n++) color[n] = CLOUD[n] * gain;
        // 空気のない天体は、縁まで明るい。雲のある惑星は、縁が暗い
        let light = lit <= 0 ? 0 : rough ? min(1.15, (2 * lit) / (lit + facing)) : kind === 'mars' ? min(1.1, lit ** 0.65 * facing ** -0.4) : lit ** 0.75 * facing ** 0.05;
        if (ring && light > 0 && sun.y * py < 0) { // 輪の影。太陽の側へたどって、輪の面を横切る所
          const s = -py / sun.y;
          const veil = ringAt(ring, hypot(px + s * sun.x, pz + s * sun.z), 1.5 / radius)[3];
          light *= (1 - veil) ** (0.6 / max(abs(sun.y), 0.05));
        }
        const night = 0.055; // 夜の側も、形が分かるくらいに残す
        for (let n = 0; n < 3; n++) out[k + n] = color[n] * (night + (1 - night) * light) + (n === 2 ? 5 : 0);
        out[k + 3] = 255 * cover;
      }
      if (!ring) continue;
      const s = -y / d.y; // 輪の面と交わる所
      const [qx, qz] = [x + s * d.x, z + s * d.z];
      const far = hypot(qx, qz);
      const blur = hypot(qx * ux + qz * uz, qx * vx + qz * vz) / far; // 1画素で変わる、中心からの遠さ
      if (!(far > ring.inner - blur && far < ring.outer + blur) || (gap > 0 && s > t)) continue;
      const [red, green, blue, veil] = ringAt(ring, far, blur);
      const thick = 1 - exp(Math.log(max(1 - veil, 0.004)) / open);
      if (!(thick > 0.01)) continue;
      [color[0], color[1], color[2]] = [red, green, blue];
      const sb = qx * sx + qz * sz; // 本体の影
      const shade = sb < 0 && sb * sb - sa * (far * far - 1) > 0 ? 0.06 : sun.y * d.y > 0 ? 0.3 : 1; // 光の当たらない面は、暗い
      const back = (out[k + 3] / 255) * (1 - thick);
      const whole = thick + back;
      for (let n = 0; n < 3; n++) out[k + n] = (color[n] * shade * thick + out[k + n] * back) / whole;
      cover = whole;
      out[k + 3] = 255 * cover;
    }
  }
  return image;
}

// 中心から far の所の、輪の色(赤・緑・青)と濃さ(0〜1)を、SPOT に入れる。幅 wide の間をならす
const SPOT = [0, 0, 0, 0];
function ringAt({ inner, outer, sums }: NonNullable<Skin['ring']>, far: number, wide: number): number[] {
  const scale = RING.long / (outer - inner);
  const at = (far - inner) * scale;
  const half = max(0.5, (wide * scale) / 2);
  const [low, high] = [min(RING.long, max(0, at - half)), min(RING.long, max(0, at + half))];
  const [i, j] = [min(RING.long - 1, Math.floor(low)), min(RING.long - 1, Math.floor(high))];
  for (let n = 3; n >= 0; n--) {
    const sum = sums[n];
    const all = sum[j] + (sum[j + 1] - sum[j]) * (high - j) - sum[i] - (sum[i + 1] - sum[i]) * (low - i);
    SPOT[n] = n === 3 ? all / (2 * half) : SPOT[3] > 0 ? all / (2 * half * SPOT[3]) : 0;
  }
  return SPOT;
}
