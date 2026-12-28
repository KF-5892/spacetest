import * as THREE from 'three';
import type { Heightfield } from './heightfield';
import { seededRandom } from './heightfield';
import { BAKED_NOISE_GLSL } from './noise';
import { createPlumes } from './plumes';
import type { ViewWedge } from './scatter';
import { nearestCopy, VENTS } from './seascape';
import { SEA_GLSL, THING_ORDER } from './seawater';

// ============================================================
// 深海の熱水噴出孔(FR-27)
//  - 煙突は、細い塔が寄り集まった形。いちばん高いものは40mで、頂上は水深711mにある
//    (2026年に報告された東青ヶ島カルデラの煙突)。まわりのものは平均9mほど(エンデバー熱水域の測量)
//  - 塔の先から、灰色の熱水がまわりの海水を巻き込みながら昇る
// ============================================================

const TALLEST = 40;
const TOP = VENTS.y + TALLEST;
const SIGHT = 260;    // これより遠ければ、灯りも届かず見えない
const MARGIN = 3;     // 機体と塔の間に空ける距離

interface Chimney {
  x: number; z: number;
  foot: number;   // 根元の高さ
  height: number;
  radius: number; // 根元の、寄り集まった塔を含めた半径
}

// 煙突をなす塔の1本
interface Spire {
  x: number; z: number;
  foot: number;
  height: number;
  radius: number;
  lean: [number, number]; // 頂上が根元からずれる長さ
  phase: number[];        // でこぼこの乱れ方
}

// 高さの割合 t での太さ。根元ほど太く、先は尖りすぎない
function taper(t: number): number {
  return 0.2 + 0.8 * (1 - t) ** 1.35;
}

// 高さの割合 t での、塔の中心
function axis({ x, z, radius, lean, phase }: Spire, t: number): [number, number] {
  const sway = 0.18 * radius * t;
  return [x + lean[0] * t * t + sway * Math.sin(t * 7 + phase[1]), z + lean[1] * t * t + sway * Math.sin(t * 6 + phase[2])];
}

function layOut(field: Heightfield): Chimney[] {
  const rand = seededRandom(711);
  const main = { x: VENTS.x, z: VENTS.z, foot: VENTS.y, height: TALLEST, radius: 7.5 };
  const chimneys: Chimney[] = [main];
  for (let tries = 0; chimneys.length < 13 && tries < 400; tries++) {
    const a = rand() * Math.PI * 2;
    const r = 24 + 100 * rand();
    const [x, z] = [VENTS.x + r * Math.cos(a), VENTS.z + r * Math.sin(a)];
    const height = 3.5 + 16 * rand() ** 1.7;
    if (chimneys.some((c) => Math.hypot(c.x - x, c.z - z) < 15 + c.radius)) continue;
    chimneys.push({ x, z, foot: field.at(x, z), height, radius: 1.3 + 0.17 * height });
  }
  return chimneys;
}

// 輪を積み重ね、軸を揺らし、ところどころを棚のように張り出させる
function addSpire(position: number[], index: number[], spire: Spire): void {
  const { foot, height, radius, phase: p } = spire;
  const spokes = Math.max(7, Math.min(15, Math.round(6 + radius * 2)));
  const rings = Math.max(8, Math.min(34, Math.round(6 + height * 0.8)));
  const from = position.length / 3;
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const y = foot - 2.5 + (height + 2.5) * t;
    const shelf = 1 + 0.16 * Math.max(0, Math.sin(t * height * 0.8 + p[0])) ** 3;
    const round = i === rings ? 0.05 : i === rings - 1 ? 0.62 : 1;
    const [cx, cz] = axis(spire, t);
    for (let s = 0; s < spokes; s++) {
      const a = (s / spokes) * Math.PI * 2;
      const lump = 1 + 0.17 * Math.sin(3 * a + p[3] + t * 5) + 0.12 * Math.sin(5 * a + p[4] - t * 11) + 0.10 * Math.sin(2 * a + t * height * 1.3 + p[5]);
      const r = radius * taper(t) * shelf * round * lump;
      position.push(cx + r * Math.cos(a), y, cz + r * Math.sin(a));
      if (i === 0) continue;
      const [q, w] = [from + (i - 1) * spokes + s, from + (i - 1) * spokes + ((s + 1) % spokes)];
      index.push(q, q + spokes, w, w, q + spokes, w + spokes);
    }
  }
}

export interface Vents {
  group: THREE.Group;
  smoke: THREE.Mesh; // 水面より後に描く
  follow(camera: THREE.Vector3, view: ViewWedge): void;
  keepOff(pos: THREE.Vector3): void;
}

export function createVents(field: Heightfield, uniforms: Record<string, THREE.IUniform>): Vents {
  const rand = seededRandom(820);
  const position: number[] = [];
  const index: number[] = [];
  const spires: Spire[] = [];
  const mouths: { x: number; y: number; z: number; size: number }[] = [];
  const raise = (x: number, z: number, foot: number, height: number, radius: number): Spire => {
    const lean = (): number => (rand() - 0.5) * 0.12 * height;
    const spire: Spire = { x, z, foot, height, radius, lean: [lean(), lean()], phase: Array.from({ length: 6 }, () => rand() * 6.28) };
    spires.push(spire);
    addSpire(position, index, spire);
    return spire;
  };
  const vent = (spire: Spire, size: number) => {
    const [x, z] = axis(spire, 1);
    mouths.push({ x, y: spire.foot + spire.height, z, size });
  };
  for (const { x, z, foot, height, radius } of layOut(field)) {
    // 1本の高い塔のまわりに、低い塔が寄り添う
    vent(raise(x, z, foot, height, radius * 0.62), Math.min(1, 0.45 + height / 45));
    const beside = 2 + Math.floor(height / 7);
    for (let i = 0; i < beside; i++) {
      const a = (i + rand() * 0.6) * (6.28 / beside);
      const r = radius * (0.45 + 0.4 * rand());
      const low = raise(x + r * Math.cos(a), z + r * Math.sin(a), foot, height * (0.2 + 0.45 * rand()), radius * (0.24 + 0.16 * rand()));
      if (height === TALLEST && i % 2 === 0) vent(low, 0.55);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const towers = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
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
      ${BAKED_NOISE_GLSL}
      void main() {
        vec3 N = normalize(vNormal);
        // 上からと横からの2方向で模様を貼り、面の向きに応じて混ぜる
        float up = smoothstep(0.5, 0.8, abs(N.y));
        vec2 side = vec2(abs(N.x) > abs(N.z) ? vAt.z : vAt.x, vAt.y * 0.6);
        vec2 at = mix(side, vAt.xz, step(0.5, up));
        vec4 big = noises(at * 0.35);
        vec4 n = noises(at * 1.7);
        vec4 grain = noises(at * 7.0);
        N = normalize(N + 0.8 * vec3(n.x, 0.5 * n.y, n.z) + 0.5 * vec3(grain.x, grain.y, grain.z));
        // 黒っぽい硫化物の地に、鉄さびと、白い硬石膏や微生物のマットがまだらに付く
        vec3 albedo = mix(vec3(0.085, 0.078, 0.070), vec3(0.17, 0.145, 0.115), smoothstep(-0.2, 0.4, n.w));
        albedo = mix(albedo, vec3(0.30, 0.135, 0.045), smoothstep(0.10, 0.45, big.x + 0.5 * n.x) * 0.85);
        albedo = mix(albedo, vec3(0.66, 0.63, 0.55), smoothstep(0.16, 0.42, big.y + 0.6 * n.y + 0.22 * N.y));
        albedo *= 1.0 + 0.9 * grain.w;
        gl_FragColor = vec4(seen(albedo, N, vRel, 1.0), 1.0);
      }
    `,
  }));
  towers.renderOrder = THING_ORDER;
  towers.frustumCulled = false; // 位置は follow() で決める

  // 噴き出し口は10cmほどだが、まわりの海水を巻き込んで、20m昇るころには幅14mになる
  const smoke = createPlumes(mouths, {
    puffs: 22, rise: 95, seconds: 60, start: 0.5, spread: 0.24, drift: [0.10, 0.05], albedo: [0.17, 0.165, 0.155], opacity: 0.8, haze: 0, sight: SIGHT,
  }, uniforms);

  const group = new THREE.Group();
  group.add(towers);
  return {
    group,
    smoke,
    follow(camera, view) {
      const { x, z } = nearestCopy(VENTS, camera);
      const near = Math.hypot(camera.x - x, camera.y - VENTS.y, camera.z - z) < SIGHT && view.sees(x - camera.x, z - camera.z, 160);
      for (const mesh of [towers, smoke]) {
        mesh.visible = near;
        mesh.position.set(x - VENTS.x, 0, z - VENTS.z);
      }
    },
    keepOff(pos) {
      if (pos.y > TOP + MARGIN || Math.hypot(pos.x - VENTS.x, pos.z - VENTS.z) > 160) return;
      for (const s of spires) {
        const over = pos.y - (s.foot + s.height);
        if (over > MARGIN) continue;
        const t = THREE.MathUtils.clamp((pos.y - s.foot) / s.height, 0, 1);
        const [cx, cz] = axis(s, t);
        const [dx, dz] = [pos.x - cx, pos.z - cz];
        const away = Math.hypot(dx, dz);
        // 頂上の上では、まるく狭まる
        const reach = (1.3 * s.radius * taper(t) + MARGIN) * Math.sqrt(1 - (Math.max(0, over) / MARGIN) ** 2);
        if (away >= reach) continue;
        pos.x = cx + (away > 1e-3 ? dx / away : 1) * reach;
        pos.z = cz + (away > 1e-3 ? dz / away : 0) * reach;
      }
    },
  };
}
