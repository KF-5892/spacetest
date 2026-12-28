import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Heightfield } from './heightfield';
import { seededRandom } from './heightfield';
import { BAKED_NOISE_GLSL } from './noise';
import { Scatter } from './scatter';
import type { ViewWedge } from './scatter';
import { CARPET_SLOPE, COLONY, coverOf, nearestCopy, SEA_SIZE } from './seascape';
import type { SeaTerrain } from './seascape';
import { NET_GLSL, SEA_GLSL, THING_ORDER } from './seawater';

// ============================================================
// 礁のサンゴ(FR-27)
//  - 塊状・テーブル状・枝状・葉状の4つの形を、水深帯ごとの割合で並べる
//  - 地面の高さは並べるときに調べて持たせるので、頂点シェーダは地形を読まない
// ============================================================

// 丸い塊の敷きつめられた模様。turn は並べる向きで、長さが地形1周期の中で繰り返す回数。xy=傾き, z=高さ(塊どうしの境目で0), w=塊ごとの乱数
export const CARPET_GLSL = /* glsl */ `
uniform sampler2D uCarpet;
vec4 carpet(vec2 at, vec2 turn) {
  mat2 m = mat2(turn.x, turn.y, -turn.y, turn.x);
  vec4 c = texture2D(uCarpet, m * (at / ${SEA_SIZE.toFixed(1)}));
  return vec4((c.xy - 128.0 / 255.0) * ${(2 * CARPET_SLOPE).toFixed(1)} * m / length(turn), c.zw);
}
`;

// 生きているサンゴの色。id は群体ごとの乱数
export const CORAL_GLSL = /* glsl */ `
vec3 coralColor(float id) {
  vec3 c = mix(vec3(0.29, 0.185, 0.085), vec3(0.21, 0.195, 0.075), smoothstep(0.18, 0.22, id));
  c = mix(c, vec3(0.42, 0.32, 0.16), smoothstep(0.44, 0.48, id));
  c = mix(c, vec3(0.30, 0.18, 0.27), smoothstep(0.78, 0.82, id));
  return mix(c, vec3(0.17, 0.27, 0.13), smoothstep(0.90, 0.93, id));
}
`;

const VERTEX = /* glsl */ `
attribute vec4 place;  // x, z, 半径, 乱数
attribute vec4 detail; // 地面の高さ, 地面の傾き(x, z), 高さの倍率
uniform vec2 uOrigin;
uniform float uRange;
varying vec3 vRel;
varying vec3 vShape;
varying vec3 vNormal;
flat varying float vRandom;
void main() {
  vec2 center = uOrigin + place.xy;
  float away = length(vec3(center, detail.x - cameraPosition.y));
  float radius = place.z * (1.0 - smoothstep(0.75, 1.0, away / uRange));
  vec3 stretch = vec3(1.0, detail.w, 1.0) * radius;
  float turn = fract(place.w * 17.0) * 6.2832;
  mat2 m = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
  vec3 q = position * stretch;
  q.xz = m * q.xz;
  vec3 n = normal / vec3(1.0, detail.w, 1.0);
  n.xz = m * n.xz;
  vShape = position;
  vRandom = place.w;
  // 地面の傾きにそって寝かせる
  vNormal = vec3(n.xz - detail.yz * n.y, n.y).xzy;
  vRel = vec3(center.x + q.x, detail.x + dot(detail.yz, q.xz) + q.y - cameraPosition.y, center.y + q.z);
  gl_Position = radius <= 0.0 ? vec4(0.0, 0.0, 2.0, 1.0) : projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
varying vec3 vRel;
varying vec3 vShape;
varying vec3 vNormal;
flat varying float vRandom;
${SEA_GLSL}
${NET_GLSL}
${BAKED_NOISE_GLSL}
${CORAL_GLSL}
void main() {
  vec3 N = normalize(gl_FrontFacing ? vNormal : -vNormal);
  // 骨格の細かな凹凸
  vec2 at = vShape.xz * 5.0 + vShape.y * vec2(3.1, 4.3) + vRandom * 60.0;
  vec4 n = noises(at);
  float close = 1.0 - smoothstep(0.05, 0.35, length(fwidth(at)));
  vec4 grain = close > 0.0 ? noises(at * 5.0) * close : vec4(0.0);
  N = normalize(N + 0.55 * vec3(n.x, 0.4 * n.y, n.z) + 0.5 * vec3(grain.x, 0.0, grain.y));
  float id = fract(vRandom * 7.0);
  vec3 albedo = coralColor(id) * (1.0 + 0.6 * n.w + 0.7 * grain.z);
  // 枝や葉の先は、伸びているところなので白っぽい
  albedo = mix(albedo, vec3(0.62, 0.55, 0.46), TIP);
  // 2023〜2025年の世界的な白化で、色を失った群体
  float bleached = step(0.86, fract(vRandom * 31.0));
  albedo = mix(albedo, vec3(0.60, 0.57, 0.50) * (1.0 + 0.7 * n.w + 0.7 * grain.z), bleached * 0.92);
  // 根元やすきまには光が届きにくい
  albedo *= mix(0.30, 1.0, smoothstep(-0.15, FOOT, vShape.y));
  vec2 ground = cameraPosition.xz + vRel.xz;
  gl_FragColor = vec4(seen(albedo, N, vRel, lightNet(ground, -(cameraPosition.y + vRel.y))), 1.0);
}
`;

interface Shape {
  geometry(fine: boolean): THREE.BufferGeometry; // 半径1に収まる形
  tip: string;  // 先端の白っぽい所(vShape の式)
  foot: number; // この高さより下を暗くする
  sizes: [number, number]; // 半径の範囲
  tall: [number, number];  // 高さの倍率
  share(depth: number): number; // その水深での割合
}

function finish(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  geometry.deleteAttribute('uv');
  geometry.deleteAttribute('normal');
  const merged = mergeVertices(geometry, 1e-3);
  merged.computeVertexNormals();
  return merged;
}

// ハマサンゴのような、でこぼこした半球
function massive(fine: boolean): THREE.BufferGeometry {
  const ball = finish(new THREE.IcosahedronGeometry(1, fine ? 4 : 2));
  const p = ball.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const lump = Math.sin(v.x * 5.1 + 1) * Math.sin(v.z * 4.7 + 2) + 0.6 * Math.sin(v.x * 9.3 - v.z * 7.9) * Math.sin(v.y * 8.1 + 1);
    v.multiplyScalar(0.88 + 0.085 * lump);
    p.setXYZ(i, v.x, Math.max(v.y * 0.75, -0.2), v.z);
  }
  return finish(ball);
}

// 断面を1周させる。縁の形は波打たせる
function lathe(profile: [number, number][], spokes: number, wobble: number, seed: number): THREE.BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  const frill = spokes > 18 ? 0.5 : 0; // 細かな波は、頂点が足りないとぎざぎざになる
  profile.forEach(([r, y], i) => {
    for (let s = 0; s < spokes; s++) {
      const a = (s / spokes) * Math.PI * 2;
      const w = 1 + wobble * r * (Math.sin(3 * a + seed) + 0.7 * Math.sin(5 * a + 2 * seed) + frill * Math.sin(9 * a + 3 * seed));
      position.push(r * w * Math.cos(a), y + 0.05 * r * Math.sin(2 * a + seed), r * w * Math.sin(a));
      if (i === 0) continue;
      const [p, q] = [(i - 1) * spokes + s, (i - 1) * spokes + ((s + 1) % spokes)];
      index.push(p, q, p + spokes, q, q + spokes, p + spokes);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

// 短い柱の上に広がる、テーブル状のミドリイシ
function table(fine: boolean): THREE.BufferGeometry {
  return fine
    ? lathe([[0.001, 0.36], [0.35, 0.36], [0.75, 0.40], [0.97, 0.46], [0.95, 0.42], [0.45, 0.27], [0.15, 0.12], [0.20, -0.2]], 30, 0.075, 1)
    : lathe([[0.001, 0.36], [0.97, 0.46], [0.15, 0.15], [0.20, -0.2]], 13, 0.075, 1);
}

// 指のような枝が込み合う、枝状のミドリイシ
function branching(fine: boolean): THREE.BufferGeometry {
  const rand = seededRandom(5);
  const parts: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const finger = (from: THREE.Vector3, to: THREE.Vector3, radius: number) => {
    const along = to.clone().sub(from);
    // 太さをほぼ保ったまま伸び、先だけが丸くすぼむ
    const stick = lathe([[radius, 0], [radius * 0.8, 0.8 * along.length()], [0.004, along.length()]], fine ? 4 : 3, 0, 0);
    stick.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, along.normalize()));
    parts.push(stick.translate(from.x, from.y, from.z));
  };
  const count = fine ? 26 : 12;
  for (let i = 0; i < count; i++) {
    const a = i * 2.39996;
    const r = Math.sqrt((i + 0.5) / count);
    const from = new THREE.Vector3(Math.cos(a) * r * 0.5, -0.15, Math.sin(a) * r * 0.5);
    const to = new THREE.Vector3(Math.cos(a + 0.4 * rand()) * r * 0.95, 0.36 + 0.25 * rand() + 0.2 * (1 - r), Math.sin(a + 0.4 * rand()) * r * 0.95);
    finger(from, to, fine ? 0.085 : 0.14);
    if (!fine) continue;
    const turn = rand() * 6.28;
    const mid = from.clone().lerp(to, 0.5);
    finger(mid, mid.clone().add(new THREE.Vector3(Math.cos(turn) * 0.17, 0.2 + 0.08 * rand(), Math.sin(turn) * 0.17)), 0.06);
  }
  return mergeGeometries(parts);
}

// 薄い葉が重なる、深めの所のサンゴ(リュウモンサンゴなど)
function foliose(fine: boolean): THREE.BufferGeometry {
  const rand = seededRandom(9);
  const plates = Array.from({ length: fine ? 9 : 5 }, (_, i, { length } = { length: fine ? 9 : 5 }) => {
    const plate = lathe([[0.02, 0.02], [0.6, 0.1], [1, 0.26]], fine ? 14 : 7, 0.11, i * 1.7);
    const size = 0.75 - (0.4 * i) / length;
    plate.scale(size, size, size);
    plate.rotateZ((rand() - 0.5) * 0.7);
    plate.rotateX((rand() - 0.5) * 0.7);
    const a = i * 2.4;
    return plate.translate(Math.cos(a) * 0.32, (0.5 * i) / length - 0.05, Math.sin(a) * 0.32);
  });
  return mergeGeometries(plates);
}

const fade = THREE.MathUtils.smoothstep;
const SHAPES: Shape[] = [
  { geometry: massive, tip: '0.0', foot: 0.45, sizes: [0.35, 1.7], tall: [0.8, 1.25], share: (d) => 0.22 + 0.12 * fade(d, 5, 15) - 0.24 * fade(d, 25, 45) },
  { geometry: table, tip: '0.55 * smoothstep(0.86, 1.04, length(vShape.xz))', foot: 0.42, sizes: [0.5, 1.6], tall: [0.7, 1.3], share: (d) => 0.34 * fade(d, 1.5, 4) * (1 - fade(d, 14, 24)) },
  { geometry: branching, tip: '0.6 * smoothstep(0.45, 0.8, vShape.y)', foot: 0.5, sizes: [0.4, 1.2], tall: [0.9, 1.4], share: (d) => 0.34 * (1 - fade(d, 14, 28)) },
  { geometry: foliose, tip: '0.45 * smoothstep(0.55, 0.85, length(vShape.xz))', foot: 0.35, sizes: [0.6, 1.8], tall: [0.8, 1.4], share: (d) => 0.6 * fade(d, 11, 24) * (1 - fade(d, 50, 72)) },
];

const TILE = 16;
const RANGE = 64;        // 水の中で見える範囲
const RANGE_ABOVE = 44;  // 水の上からは細部が見えないので、近くだけに並べる。低画質では水の中でもここまで
const STEP = 2;       // 群体を置く間隔の目安
const DEEPEST = 75;   // サンゴの生える深さの限り

// 2024年にソロモン諸島で見つかった、世界最大級のシコロサンゴの仲間の群体(34×32m, 高さ5.5m)。
// 先の丸い柱が込み合って、低いドームになっている。(x, z) は中心からの位置、r は中心から縁までを1とした割合で、戻り値は地面からの高さ
const colonyRim = (a: number) => 1 + 0.07 * Math.sin(3 * a + 1) + 0.05 * Math.sin(7 * a) + 0.035 * Math.sin(16 * a + 2);
function colonyTop(r: number, x: number, z: number): number {
  const dome = Math.max(0, 1 - r ** 3.2) ** 0.6;
  const lump = 0.8 + 0.12 * Math.sin(x * 0.9 + 2 * Math.sin(z * 0.5)) + 0.1 * Math.sin(z * 1.1 + 1.5 * Math.sin(x * 0.6));
  return (COLONY.tall + 0.6) * dome * lump - 0.6;
}

// 巨大な群体の、地面からの高さ。群体の外では0
export function colonyRise(x: number, z: number): number {
  const [dx, dz] = [x - COLONY.x, z - COLONY.z];
  const [u, v] = [dx / COLONY.a, dz / COLONY.b];
  if (u * u + v * v > 1.4) return 0;
  return Math.max(0, colonyTop(Math.hypot(u, v) / colonyRim(Math.atan2(v, u)), dx, dz));
}

function createColony(field: Heightfield, uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
  const [spokes, rings] = [72, 18];
  const position: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= rings; i++) {
    for (let s = 0; s < spokes; s++) {
      const a = (s / spokes) * Math.PI * 2;
      const r = i / rings;
      const [x, z] = [COLONY.a * r * colonyRim(a) * Math.cos(a), COLONY.b * r * colonyRim(a) * Math.sin(a)];
      position.push(x, field.at(COLONY.x + x, COLONY.z + z) + colonyTop(r, x, z), z);
      if (i === 0) continue;
      const [p, q] = [(i - 1) * spokes + s, (i - 1) * spokes + ((s + 1) % spokes)];
      index.push(p, q, p + spokes, q, q + spokes, p + spokes);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vRel;
      varying vec3 vNormal;
      varying vec3 vAt;
      void main() {
        vec4 p = modelMatrix * vec4(position, 1.0);
        vAt = position;
        vNormal = normal;
        vRel = p.xyz - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * p;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vRel;
      varying vec3 vNormal;
      varying vec3 vAt;
      ${SEA_GLSL}
      ${NET_GLSL}
      ${BAKED_NOISE_GLSL}
      ${CARPET_GLSL}
      void main() {
        vec3 N = normalize(vNormal);
        vec4 n = noises(vAt.xz * 0.28 + vAt.y * 0.2);
        // 切り立った側面では、横から模様を貼る。直径0.3〜2mの、先の丸い柱の集まり
        float across = abs(N.x) > abs(N.z) ? 1.0 : 0.0;
        vec2 side = vec2(across > 0.5 ? vAt.z : vAt.x, 1.3 * vAt.y);
        vec4 top = carpet(vAt.xz + 0.9 * n.xy, vec2(610.0, 170.0));
        vec4 wall = carpet(side + 0.9 * n.xy, vec2(610.0, 170.0));
        float up = smoothstep(0.55, 0.8, N.y);
        vec4 c = mix(wall, top, up);
        vec4 grain = noises(mix(side, vAt.xz, step(0.5, up)) * 6.0);
        N = normalize(N - 0.85 * mix(vec3((1.0 - across) * wall.x, wall.y, across * wall.x), vec3(top.x, 0.0, top.y), up) + 0.25 * vec3(grain.x, 0.0, grain.y));
        // 茶色を主に、明るい黄・青・赤の斑がまじる
        float id = up > 0.5 ? top.w : wall.w;
        vec3 albedo = mix(vec3(0.25, 0.165, 0.085), vec3(0.40, 0.33, 0.13), smoothstep(0.55, 0.75, id));
        albedo = mix(albedo, vec3(0.16, 0.19, 0.24), smoothstep(0.86, 0.90, id));
        albedo = mix(albedo, vec3(0.38, 0.15, 0.11), smoothstep(0.94, 0.96, id));
        albedo *= (1.0 + 0.5 * n.z + 0.8 * grain.z) * mix(0.2, 1.3, smoothstep(0.0, 0.55, c.z));
        gl_FragColor = vec4(seen(albedo, N, vRel, lightNet(cameraPosition.xz + vRel.xz, -(cameraPosition.y + vRel.y))), 1.0);
      }
    `,
  }));
  mesh.renderOrder = THING_ORDER;
  mesh.frustumCulled = false; // 映るかどうかは follow() で決める
  return mesh;
}

export interface Corals {
  group: THREE.Group;
  follow(camera: THREE.Vector3, view: ViewWedge, lite: boolean): void;
}

export function createCorals(field: Heightfield, terrain: SeaTerrain, uniforms: Record<string, THREE.IUniform>): Corals {
  const group = new THREE.Group();
  const cover = coverOf(terrain);
  const range = { value: RANGE };
  const scatters = SHAPES.map((shape, k) => {
    const scatter = new Scatter([shape.geometry(true), shape.geometry(false)], 8, {
      tile: TILE,
      range: RANGE,
      detail: [TILE],
      capacity: 3000,
      bulk: 2.5,
      salt: 60 + k,
      period: SEA_SIZE,
      fill(x0, z0, rand, put) {
        const middle = field.at(x0 + TILE / 2, z0 + TILE / 2);
        if (middle > 12 || middle < -DEEPEST - 20) return;
        for (let j = 0; j < TILE / STEP; j++) {
          for (let i = 0; i < TILE / STEP; i++) {
            const [dx, dz, luck, id, big] = [(i + rand()) * STEP, (j + rand()) * STEP, rand(), rand(), rand()];
            const [x, z] = [x0 + dx, z0 + dz];
            const y = field.at(x, z);
            if (y > -1.4 || y < -DEEPEST) continue;
            const chance = shape.share(-y) * cover(x, z);
            if (luck > chance) continue;
            if (Math.hypot(x - COLONY.x, z - COLONY.z) < COLONY.a + 2) continue;
            const [low, high] = shape.sizes;
            const radius = Math.min(low + (high - low) * big ** 2.2, -y * 0.5);
            const slope = 1.5;
            const [sx, sz] = [(field.at(x + slope, z) - field.at(x - slope, z)) / (2 * slope), (field.at(x, z + slope) - field.at(x, z - slope)) / (2 * slope)];
            if (Math.hypot(sx, sz) > 1.4) continue;
            put(dx, dz, radius, id, y - 0.06, sx, sz, shape.tall[0] + (shape.tall[1] - shape.tall[0]) * rand());
          }
        }
      },
    });
    for (const geometry of scatter.geometries) {
      const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
        uniforms: { ...uniforms, uOrigin: scatter.origin, uRange: range },
        defines: { TIP: shape.tip, FOOT: shape.foot.toFixed(2) },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        side: THREE.DoubleSide,
      }));
      mesh.renderOrder = THING_ORDER;
      mesh.frustumCulled = false; // 頂点はシェーダで動かす
      group.add(mesh);
    }
    return scatter;
  });
  const colony = createColony(field, uniforms);
  group.add(colony);

  return {
    group,
    follow(camera, view, lite) {
      group.visible = camera.y < RANGE_ABOVE && camera.y > -DEEPEST - RANGE;
      if (!group.visible) return;
      range.value = lite ? RANGE_ABOVE : THREE.MathUtils.lerp(RANGE, RANGE_ABOVE, THREE.MathUtils.smoothstep(camera.y, 0, 12));
      for (const scatter of scatters) scatter.follow(camera.x, camera.z, view);
      const { x, z } = nearestCopy(COLONY, camera);
      colony.position.set(x, 0, z);
      colony.visible = view.sees(x - camera.x, z - camera.z, COLONY.a + 3);
    },
  };
}
