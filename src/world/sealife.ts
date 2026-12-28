import * as THREE from 'three';
import type { Heightfield } from './heightfield';
import { seededRandom } from './heightfield';
import { Scatter } from './scatter';
import type { ViewWedge } from './scatter';
import { COLONY, coverOf, nearestCopy, SEA_SIZE } from './seascape';
import type { SeaTerrain } from './seascape';
import { NET_GLSL, SEA_GLSL, THING_ORDER } from './seawater';

// ============================================================
// 礁の生き物(FR-27)
//  - ギンガメアジの群れ: 昼は礁の水路に大群で集まる(FishBase)。水路の口で渦を巻く
//  - オニイトマキエイ: 1匹で、10mより浅い所を泳ぐ(NOAA)。巨大なサンゴのまわりを回る
//  - 礁の小魚: サンゴの上に、10匹前後で群れる
// 位置も体のくねりも時刻から決まるので、毎フレームの計算は頂点シェーダだけで済む
// ============================================================

const SCHOOL = { x: 424, y: -8.6, z: -866, count: 680, near: 3.2, far: 8.6, tall: 3.0, length: 0.62, speed: 1.1 };
const MANTA = { x: COLONY.x, y: -5.6, z: COLONY.z, radius: 22, span: 4.6, speed: 1.4 };
const SIGHT = 130; // これより遠い生き物は、水に溶けて見えない

// 魚の体。長さ1で、+x を向く。spokes は胴まわりの頂点の数
function createFish(stations: [number, number, number][], spokes: number): THREE.BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  // 位置, 背から腹までの半分, 厚みの半分
  stations.forEach(([x, tall, wide], i) => {
    for (let s = 0; s < spokes; s++) {
      const a = ((s + 0.5) / spokes) * Math.PI * 2;
      position.push(x, tall * Math.cos(a), wide * Math.sin(a));
      if (i === 0) continue;
      const [p, q] = [(i - 1) * spokes + s, (i - 1) * spokes + ((s + 1) % spokes)];
      index.push(p, p + spokes, q, q, p + spokes, q + spokes);
    }
  });
  // 二またの尾びれと、背びれ・尻びれ
  const base = position.length / 3;
  position.push(-0.3, 0.02, 0, -0.53, 0.17, 0, -0.42, 0, 0, -0.53, -0.17, 0, -0.3, -0.02, 0, 0.05, 0.13, 0, -0.14, 0.2, 0, -0.27, 0.04, 0, 0, -0.13, 0, -0.16, -0.19, 0, -0.27, -0.04, 0);
  index.push(base, base + 1, base + 2, base + 4, base + 2, base + 3, base, base + 2, base + 4, base + 5, base + 6, base + 7, base + 8, base + 10, base + 9);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

const SWIM_GLSL = /* glsl */ `
varying vec3 vRel;
varying vec3 vShape;
varying vec3 vNormal;
flat varying vec2 vTint; // 種類, 個体ごとの乱数
uniform float uTime;
// カメラから見て at にいる、長さ size の魚。heading の向きへ泳ぎ、尾に近いほど大きく体を振る
void swim(vec3 at, vec3 heading, float size, float beat) {
  vec3 f = normalize(heading);
  vec3 r = normalize(cross(f, vec3(0.0, 1.0, 0.0)));
  vec3 u = cross(r, f);
  float tail = 0.5 - position.x;
  float bend = 0.13 * tail * tail * sin(beat - 4.0 * tail);
  vShape = position;
  vNormal = f * normal.x + u * normal.y + r * normal.z;
  vRel = at + size * (f * position.x + u * position.y + r * (position.z + bend));
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.0);
}
`;

const FISH_FRAGMENT = (color: string) => /* glsl */ `
varying vec3 vRel;
varying vec3 vShape;
varying vec3 vNormal;
flat varying vec2 vTint;
${SEA_GLSL}
${NET_GLSL}
${color}
void main() {
  vec3 N = normalize(gl_FrontFacing ? vNormal : -vNormal);
  vec3 dir = normalize(vRel);
  float shine;
  vec3 albedo = fishColor(shine);
  // 目
  albedo *= smoothstep(0.012, 0.024, length(vShape.xy - vec2(0.37, 0.025)));
  // うろこが、日の光をひらめかせて返す
  albedo *= 1.0 + shine * pow(max(dot(N, normalize(SUN_BELOW - dir)), 0.0), 20.0);
  gl_FragColor = vec4(seen(albedo, N, vRel, lightNet(cameraPosition.xz + vRel.xz, -(cameraPosition.y + vRel.y))), 1.0);
}
`;

function createSchool(uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
  const rand = seededRandom(1917);
  const body = createFish([[0.5, 0.015, 0.01], [0.38, 0.115, 0.045], [0.16, 0.185, 0.066], [-0.08, 0.16, 0.056], [-0.32, 0.024, 0.014]], 6);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(body.index);
  for (const name of ['position', 'normal']) geometry.setAttribute(name, body.getAttribute(name));
  const place = new Float32Array(SCHOOL.count * 4);
  for (let i = 0; i < SCHOOL.count; i++) {
    const r = Math.sqrt(rand());
    place.set([SCHOOL.near + (SCHOOL.far - SCHOOL.near) * r, (rand() + rand() - 1) * SCHOOL.tall, rand() * 6.2832, rand()], i * 4);
  }
  geometry.setAttribute('place', new THREE.InstancedBufferAttribute(place, 4)); // 渦の半径, 高さ, 位相, 乱数
  geometry.instanceCount = SCHOOL.count;
  return new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 place;
      ${SWIM_GLSL}
      void main() {
        float bob = uTime * 0.27 + place.w * 71.0;
        float r = place.x + 1.1 * sin(uTime * 0.19 + place.w * 44.0);
        float turn = place.z + uTime * ${SCHOOL.speed.toFixed(2)} / place.x;
        vec3 at = vec3(cos(turn) * r, place.y + 0.8 * sin(bob), sin(turn) * r);
        vTint = vec2(0.0, place.w);
        swim((modelMatrix * vec4(at, 1.0)).xyz - cameraPosition, vec3(-sin(turn), 0.16 * cos(bob), cos(turn)),
          ${SCHOOL.length.toFixed(2)} * (0.85 + 0.3 * place.w), uTime * 9.0 + place.w * 90.0);
      }
    `,
    fragmentShader: FISH_FRAGMENT(/* glsl */ `
      vec3 fishColor(out float shine) {
        shine = 2.2;
        return mix(vec3(0.46, 0.50, 0.51), vec3(0.10, 0.15, 0.16), smoothstep(0.02, 0.11, vShape.y));
      }
    `),
    side: THREE.DoubleSide,
  }));
}

function createReefFish(field: Heightfield, terrain: SeaTerrain, uniforms: Record<string, THREE.IUniform>): { mesh: THREE.Mesh; scatter: Scatter } {
  const [tile, range] = [16, 44];
  const cover = coverOf(terrain);
  const scatter = new Scatter([createFish([[0.5, 0.02, 0.01], [0.2, 0.2, 0.07], [-0.3, 0.03, 0.015]], 4)], 8, {
    tile, range, capacity: 2200, bulk: 4, salt: 71, period: SEA_SIZE,
    fill(x0, z0, rand, put) {
      for (let g = 0; g < 4; g++) {
        const [dx, dz, luck] = [rand() * tile, rand() * tile, rand()];
        const [x, z] = [x0 + dx, z0 + dz];
        const ground = field.at(x, z);
        if (ground > -2.8 || ground < -40 || luck > cover(x, z)) continue;
        const kind = Math.floor(rand() * 4);
        const count = kind === 3 ? 2 + Math.floor(rand() * 3) : 8 + Math.floor(rand() * 10); // チョウチョウウオの仲間は、つがいか数匹でいる
        const y = Math.min(ground + 1.1 + 1.6 * rand(), -1.2);
        for (let i = 0; i < count; i++) put(dx, dz, (kind === 3 ? 0.19 : 0.10) * (0.8 + 0.5 * rand()), rand(), y, 0.6 + 1.1 * rand(), kind, 0);
      }
    },
  });
  const mesh = new THREE.Mesh(scatter.geometries[0], new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uOrigin: scatter.origin },
    vertexShader: /* glsl */ `
      attribute vec4 place;  // x, z, 体長, 乱数
      attribute vec4 detail; // 群れの中心の高さ, 広がり, 種類
      uniform vec2 uOrigin;
      ${SWIM_GLSL}
      void main() {
        // ゆっくり向きを変えながら、群れの中心のまわりを行き来する
        vec3 pace = 0.35 + 0.5 * fract(place.w * vec3(13.0, 37.0, 71.0));
        vec3 q = uTime * pace + 6.2832 * fract(place.w * vec3(19.0, 53.0, 97.0));
        vec3 reach = detail.y * vec3(1.0, 0.45, 1.0);
        vec3 at = vec3(uOrigin.x + place.x, detail.x - cameraPosition.y, uOrigin.y + place.y) + reach * sin(q);
        float size = place.z * (1.0 - smoothstep(0.7, 1.0, length(at) / ${range.toFixed(1)}));
        vTint = vec2(detail.z, place.w);
        swim(at, reach * pace * cos(q) * vec3(1.0, 0.4, 1.0), size, uTime * 14.0 + place.w * 90.0);
      }
    `,
    fragmentShader: FISH_FRAGMENT(/* glsl */ `
      vec3 fishColor(out float shine) {
        shine = 1.0;
        if (vTint.x < 0.5) return mix(vec3(0.24, 0.62, 0.60), vec3(0.10, 0.42, 0.48), smoothstep(0.0, 0.12, vShape.y)); // デバスズメダイ
        if (vTint.x < 1.5) return mix(vec3(0.86, 0.42, 0.22), vec3(0.80, 0.26, 0.10), smoothstep(0.0, 0.12, vShape.y)); // ハナダイ
        if (vTint.x < 2.5) return vec3(0.72) * (0.08 + 0.92 * step(0.5, fract(vShape.x * 3.2 + 0.35)));                 // ミスジリュウキュウスズメダイ
        return mix(vec3(0.88, 0.70, 0.10), vec3(0.05), smoothstep(0.30, 0.33, vShape.x) * (1.0 - smoothstep(0.42, 0.45, vShape.x)));
      }
    `),
    side: THREE.DoubleSide,
  }));
  return { mesh, scatter };
}

// 体の幅の半分を1とし、+x を向く
function createManta(uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
  const [columns, rows] = [16, 6];
  const position: number[] = [];
  const index: number[] = [];
  for (const face of [1, -1]) {
    const from = position.length / 3;
    for (let i = 0; i <= columns; i++) {
      const s = (i / columns) * 2 - 1;
      const w = Math.abs(s);
      const front = -0.16 + 0.55 * (1 - w ** 1.7);
      const back = -0.16 - 0.2 * (1 - w) ** 1.5;
      for (let j = 0; j <= rows; j++) {
        const c = j / rows;
        const thick = 0.085 * (1 - w) ** 1.3 * Math.sin(Math.PI * (0.03 + 0.94 * c ** 0.8)) ** 0.7;
        position.push(front + (back - front) * c, face * thick * (face > 0 ? 1 : 0.6), s);
        if (i === 0 || j === 0) continue;
        const [p, q] = [from + (i - 1) * (rows + 1) + j - 1, from + i * (rows + 1) + j - 1];
        if (face > 0) index.push(p, p + 1, q, q, p + 1, q + 1);
        else index.push(p, q, p + 1, q, q + 1, p + 1);
      }
    }
  }
  // 口の両わきのひれと、細い尾
  const base = position.length / 3;
  position.push(0.36, 0, 0.17, 0.56, -0.03, 0.12, 0.38, 0, 0.09, 0.36, 0, -0.17, 0.56, -0.03, -0.12, 0.38, 0, -0.09, -0.34, 0, 0.014, -0.95, 0, 0, -0.34, 0, -0.014);
  index.push(base, base + 1, base + 2, base + 3, base + 5, base + 4, base + 6, base + 8, base + 7);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vRel;
      varying vec3 vShape;
      varying vec3 vNormal;
      uniform float uTime;
      void main() {
        float wing = abs(position.z);
        float flap = uTime * 1.7 - 1.2 * wing;
        vec3 q = position;
        q.y += pow(wing, 1.6) * 0.34 * sin(flap);
        vec3 n = normal;
        n.z -= sign(position.z) * n.y * 0.5 * pow(wing, 0.6) * sin(flap);
        // 輪を描いて回る。内側へ少し体を傾ける
        float turn = uTime * ${(MANTA.speed / MANTA.radius).toFixed(4)};
        vec3 f = vec3(-sin(turn), 0.0, cos(turn));
        vec3 r = normalize(vec3(-cos(turn), -0.22, -sin(turn)));
        vec3 u = cross(r, f);
        vShape = position;
        vNormal = f * n.x + u * n.y + r * n.z;
        vec3 at = vec3(cos(turn) * ${MANTA.radius.toFixed(1)}, 0.7 * sin(uTime * 0.11), sin(turn) * ${MANTA.radius.toFixed(1)});
        vRel = (modelMatrix * vec4(at, 1.0)).xyz - cameraPosition + ${(MANTA.span / 2).toFixed(2)} * (f * q.x + u * q.y + r * q.z);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vRel;
      varying vec3 vShape;
      varying vec3 vNormal;
      ${SEA_GLSL}
      ${NET_GLSL}
      void main() {
        vec3 N = normalize(gl_FrontFacing ? vNormal : -vNormal);
        // 背は黒く、肩に白い模様がある。腹は白い
        float shoulder = smoothstep(0.05, 0.0, abs(vShape.x - 0.20 + 0.35 * abs(vShape.z))) * smoothstep(0.08, 0.16, abs(vShape.z)) * smoothstep(0.62, 0.45, abs(vShape.z));
        vec3 albedo = vNormal.y > 0.0 ? mix(vec3(0.030, 0.034, 0.040), vec3(0.45), shoulder) : mix(vec3(0.70), vec3(0.12), smoothstep(0.75, 0.95, abs(vShape.z)));
        gl_FragColor = vec4(seen(albedo, N, vRel, lightNet(cameraPosition.xz + vRel.xz, -(cameraPosition.y + vRel.y))), 1.0);
      }
    `,
    side: THREE.DoubleSide,
  }));
}

export interface SeaLife {
  group: THREE.Group;
  follow(camera: THREE.Vector3, view: ViewWedge, lite: boolean): void;
}

export function createSeaLife(field: Heightfield, terrain: SeaTerrain, uniforms: Record<string, THREE.IUniform>): SeaLife {
  const group = new THREE.Group();
  const school = createSchool(uniforms);
  const manta = createManta(uniforms);
  const reefFish = createReefFish(field, terrain, uniforms);
  for (const mesh of [school, manta, reefFish.mesh]) {
    mesh.renderOrder = THING_ORDER;
    mesh.frustumCulled = false; // 頂点はシェーダで動かす
    group.add(mesh);
  }
  const wanderers = [{ mesh: school, home: SCHOOL, reach: SCHOOL.far + 3 }, { mesh: manta, home: MANTA, reach: MANTA.radius + 4 }];
  return {
    group,
    follow(camera, view, lite) {
      for (const { mesh, home, reach } of wanderers) {
        const { x, z } = nearestCopy(home, camera);
        mesh.position.set(x, home.y, z);
        mesh.visible = camera.distanceTo(mesh.position) < SIGHT + reach && view.sees(x - camera.x, z - camera.z, reach);
      }
      (school.geometry as THREE.InstancedBufferGeometry).instanceCount = lite ? SCHOOL.count / 2 : SCHOOL.count;
      reefFish.mesh.visible = !lite && camera.y < 30 && camera.y > -80;
      if (reefFish.mesh.visible) reefFish.scatter.follow(camera.x, camera.z, view);
    },
  };
}
