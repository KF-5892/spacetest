import * as THREE from 'three';
import { BAKED_NOISE_GLSL } from '../noise';
import type { ViewWedge } from '../scatter';
import type { Detail } from '../surface';
import { AIR_GLSL } from './air';
import { LAND_GLSL } from './land';
import { pictureGlsl } from './ground';
import type { CityName } from './palette';
import { GRAIN } from './solid';
import { TILE } from './tile';

// 木。近いものは枝ぶりの分かる形、遠いものは丸いかたまりで描く

const CELL = 125; // まとめて選ぶ升目の一辺
const REACH: Record<Detail, number[]> = { // 形を粗くする距離と、描くのをやめる距離
  full: [70, 420, 2400],
  coarse: [40, 220, 1300],
  lite: [0, 140, 900],
};
const ROOM: Record<number, number> = { 0: 3000, 1: 16000, 2: 60000 }; // 同時に描く数の上限

interface Cell {
  x: number; // 角の位置
  z: number;
  items: Float32Array; // 木ごとに4個: 角からの x, 根もとの標高, 角からの z, 高さと乱数
}

export interface Greenery {
  group: THREE.Group;
  plant(tx: number, tz: number, trees: Int16Array): void;
  clear(tx: number, tz: number): void;
  follow(camera: THREE.Vector3, view: ViewWedge, detail: Detail): void;
  dispose(): void;
}

// sides 角柱の幹と、葉のかたまりをいくつか寄せた樹冠。高さを1として作る
function treeShape(blobs: number, detail: number, sides: number, seed: number): THREE.BufferGeometry {
  let a = seed;
  const rand = () => ((a = (a * 16807) % 2147483647) / 2147483647);
  const position: number[] = [];
  const normal: number[] = [];
  const leaf: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < sides; i++) {
    const t = (i / sides) * 2 * Math.PI;
    for (const [y, r] of [[-0.06, 0.034], [0.5, 0.018]]) {
      position.push(r * Math.cos(t), y, r * Math.sin(t));
      normal.push(Math.cos(t), 0, Math.sin(t));
      leaf.push(0);
    }
    const [p, q] = [2 * i, 2 * ((i + 1) % sides)];
    index.push(p, p + 1, q, q, p + 1, q + 1);
  }
  for (let b = 0; b < blobs; b++) {
    const main = b === 0;
    const turn = b * 2.4 + rand();
    const [cx, cy, cz, r] = blobs === 1 ? [0, 0.62, 0, 0.36]
      : main ? [0, 0.66, 0, 0.29]
      : [0.17 * Math.cos(turn), 0.44 + 0.3 * rand(), 0.17 * Math.sin(turn), 0.17 + 0.06 * rand()];
    const ball = new THREE.IcosahedronGeometry(1, detail);
    const at = ball.getAttribute('position');
    const known = new Map<string, number>();
    const first = position.length / 3;
    let n = 0;
    for (let i = 0; i < at.count; i++) {
      const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
      const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
      let k = known.get(key);
      if (k === undefined) {
        known.set(key, (k = first + n++));
        const wobble = 1 + (detail || blobs > 1 ? 0.22 : 0.1) * (rand() - 0.5);
        position.push(cx + x * r * wobble, cy + y * r * 0.95 * wobble, cz + z * r * wobble);
        // 法線は、かたまりの丸みに、木全体の丸みを混ぜる
        const out = new THREE.Vector3(cx + x * r, cy + y * r - 0.55, cz + z * r).normalize();
        normal.push(0.6 * x + 0.4 * out.x, 0.6 * y + 0.4 * out.y, 0.6 * z + 0.4 * out.z);
        leaf.push(1);
      }
      index.push(k);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('leaf', new THREE.Float32BufferAttribute(leaf, 1));
  geometry.setIndex(index);
  return geometry;
}

// 街路樹や公園の木の、葉の色(反射率の平方根)
const LEAVES: Record<CityName, string> = {
  tokyo: 'mix(vec3(0.24, 0.33, 0.17), vec3(0.40, 0.48, 0.24), luck)',
  newyork: 'mix(vec3(0.27, 0.36, 0.17), vec3(0.43, 0.50, 0.25), luck)',
  paris: 'mix(vec3(0.27, 0.35, 0.18), vec3(0.42, 0.48, 0.25), luck)',
};

export function createGreenery(uniforms: Record<string, THREE.IUniform>, mapGlsl: string, levels: number, city: CityName): Greenery {
  const group = new THREE.Group();
  const origin = { value: new THREE.Vector2() };
  const material = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uOrigin: origin },
    vertexShader: /* glsl */ `
      attribute float leaf;
      attribute vec4 place; // x, 根もとの標高, z, 高さ(m)の整数部と乱数
      uniform vec2 uOrigin;
      uniform float uTreesEnd;
      varying vec3 vRel;
      varying vec3 vBend;
      varying vec3 vLeaf;
      varying float vSunny;
      varying vec4 vWoods; // 衛星写真での林の色と、その色へ寄せる割合
      ${LAND_GLSL}
      uniform vec3 uSun;
      ${BAKED_NOISE_GLSL}
      ${pictureGlsl(city)}
      ${mapGlsl}
      void main() {
        float away = length(place.xz + uOrigin) / uTreesEnd;
        float tall = floor(place.w) * 0.1 * (1.0 - 0.85 * smoothstep(0.8, 1.0, away)); // 消える前に、低くしておく
        float luck = fract(place.w);
        float a = luck * 6.2831853 * 7.0;
        mat2 turn = mat2(cos(a), sin(a), -sin(a), cos(a));
        float wide = 0.85 + 0.5 * fract(luck * 13.7);
        vec3 p = position * tall;
        p.xz = turn * p.xz * (leaf > 0.5 ? wide : 1.0);
        vec3 root = vec3(place.x + uOrigin.x, place.y, place.z + uOrigin.y);
        vec2 at = root.xz + cameraPosition.xz;
        vRel = root + p;
        vRel.y -= cameraPosition.y + sag(root.xz);
        vBend = vec3(turn * normal.xz, normal.y).xzy;
        vLeaf = vec3(leaf, luck, position.y);
        // 自分の影を避けて、樹冠の外から日の差す方を見る
        float slope = uSun.y / length(uSun.xz);
        float out_ = 0.42 * tall + 0.8;
        vec2 toward = normalize(uSun.xz);
        vec2 spot = at + toward * out_;
        // 遠くの粗い影の絵では、となりの木の影と区別が付かないので、その分だけ大目に見る
        float slack = 1.6 * max(uReach[min(sheetFor(spot, 0.0), ${levels - 1})].w - 0.7, 0.0);
        vSunny = sunReaches(spot, place.y + 0.72 * tall + out_ * slope, vec2(0.0), slack);
        vWoods = vec4(0.0);
        if (away > 0.3) vWoods = vec4(pictureAt(at, 1000.0).rgb, smoothstep(0.3, 0.95, away) * smoothstep(0.15, 0.6, coverAt(at).x));
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vRel;
      varying vec3 vBend;
      varying vec3 vLeaf;
      varying float vSunny;
      varying vec4 vWoods;
      ${AIR_GLSL}
      ${BAKED_NOISE_GLSL}
      void main() {
        vec3 N = normalize(vBend);
        vec3 at = vRel + cameraPosition;
        float d = length(vRel);
        float near = 1.0 - smoothstep(60.0, 420.0, d);
        // 面の向きに合わせて模様を貼り、引き伸ばされないようにする
        vec3 a = abs(N);
        vec2 q = a.y > max(a.x, a.z) ? at.xz : a.x > a.z ? at.zy : at.xy;
        vec4 n = noises(q * 1.3);
        vec4 fine = noises(q * 4.7 + n.xy);
        // 輪郭を、葉の形にほつれさせる
        float rim = dot(N, -vRel) / d;
        if (vLeaf.x > 0.5 && near > 0.0 && rim < near * (0.30 + 0.9 * fine.w + 0.5 * n.y)) discard;
        N = normalize(N + near * vec3(0.9 * n.x + 1.1 * fine.x, 0.7 * n.y + 0.5 * fine.y, 0.9 * n.z + 1.1 * fine.z));
        float luck = clamp(vLeaf.y + 0.5 * n.w, 0.0, 1.0);
        vec3 stored = vLeaf.x > 0.5 ? ${LEAVES[city]} : vec3(0.36, 0.31, 0.26);
        stored *= 1.0 + near * (0.55 * fine.y + 0.35 * n.w);
        stored = mix(stored, vWoods.rgb * (0.95 + 0.5 * luck), vWoods.a * vLeaf.x);
        // 葉のかたまりの奥と下の方は暗い
        float open = mix(0.45, 1.0, smoothstep(0.30, 0.95, vLeaf.z)) * (1.0 + near * (0.6 * n.y + 0.5 * fine.w));
        float sun = vSunny * mix(0.55, 1.0, smoothstep(0.35, 0.8, vLeaf.z));
        vec3 albedo = 0.45 * stored * stored;
        vec3 light = lit(albedo, N, sun, open);
        // 葉を透かしてくる光
        light += albedo * vec3(0.9, 1.1, 0.5) * uSunlight * 0.22 * sun * pow(max(dot(normalize(vRel), uSun), 0.0), 3.0) * vLeaf.x;
        gl_FragColor = vec4(develop(throughAir(light, vRel)), 1.0);
      }
    `,
  });
  const shapes = [treeShape(5, 1, 5, 11), treeShape(3, 0, 3, 5), treeShape(1, 0, 0, 3)];
  const buffers = shapes.map((_, i) => new THREE.InstancedBufferAttribute(new Float32Array(ROOM[i] * 4), 4).setUsage(THREE.DynamicDrawUsage));
  const geometries = shapes.map((shape, i) => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(shape.index);
    for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
    geometry.setAttribute('place', buffers[i]);
    geometry.instanceCount = 0;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    group.add(mesh);
    return geometry;
  });

  const cells = new Map<string, Cell[]>();
  let changed = false;
  let last = '';
  return {
    group,
    plant(tx, tz, trees) {
      const side = TILE / CELL;
      const lists = Array.from({ length: side * side }, (): number[] => []);
      for (let i = 0; i < trees.length; i += 4) {
        const [x, z] = [trees[i] * GRAIN + TILE / 2, trees[i + 2] * GRAIN + TILE / 2];
        const [cx, cz] = [Math.min(side - 1, Math.max(0, Math.floor(x / CELL))), Math.min(side - 1, Math.max(0, Math.floor(z / CELL)))];
        const packed = trees[i + 3] & 0xffff;
        lists[cz * side + cx].push(x - cx * CELL, trees[i + 1] * GRAIN, z - cz * CELL, Math.round((packed & 2047) / 10) + ((packed >> 11) + 0.5) / 16);
      }
      cells.set(`${tx},${tz}`, lists.map((items, k) => ({ x: tx * TILE + (k % side) * CELL, z: tz * TILE + Math.floor(k / side) * CELL, items: Float32Array.from(items) })).filter((cell) => cell.items.length));
      changed = true;
    },
    clear(tx, tz) {
      cells.delete(`${tx},${tz}`);
      changed = true;
    },
    follow({ x, z }, view, detail) {
      const [cx, cz] = [Math.floor(x / 50) * 50, Math.floor(z / 50) * 50];
      origin.value.set(cx - x, cz - z);
      const reach = REACH[detail];
      uniforms.uTreesEnd.value = reach[2];
      const seen: { cell: Cell; lod: number; d: number }[] = [];
      let sign = `${cx},${cz}`;
      let k = 0;
      for (const list of cells.values()) {
        for (const cell of list) {
          k++;
          const [dx, dz] = [cell.x + CELL / 2 - x, cell.z + CELL / 2 - z];
          const nearest = Math.max(0, Math.hypot(dx, dz) - CELL * 0.71);
          const lod = reach.findIndex((far) => nearest < far);
          if (lod < 0 || !view.sees(dx, dz, CELL * 0.71 + 8)) continue;
          seen.push({ cell, lod, d: nearest });
          sign += `;${k}`;
        }
      }
      if (!changed && sign === last) return;
      changed = false;
      last = sign;
      const counts = [0, 0, 0];
      // 近い升目を先に入れ、数が上限を超えたら遠い方から省く
      seen.sort((a, b) => a.d - b.d);
      for (const { cell, lod } of seen) {
        const out = buffers[lod].array as Float32Array;
        const { items } = cell;
        const [ox, oz] = [cell.x - cx, cell.z - cz];
        let n = counts[lod];
        const room = Math.min(ROOM[lod] - n, items.length / 4);
        for (let i = 0; i < room; i++, n++) {
          out[4 * n] = items[4 * i] + ox;
          out[4 * n + 1] = items[4 * i + 1];
          out[4 * n + 2] = items[4 * i + 2] + oz;
          out[4 * n + 3] = items[4 * i + 3];
        }
        counts[lod] = n;
      }
      geometries.forEach((geometry, i) => {
        geometry.instanceCount = counts[i];
        buffers[i].clearUpdateRanges();
        buffers[i].addUpdateRange(0, 4 * counts[i]);
        buffers[i].needsUpdate = true;
      });
    },
    dispose() {
      geometries.forEach((g) => g.dispose());
      shapes.forEach((g) => g.dispose());
      material.dispose();
    },
  };
}
