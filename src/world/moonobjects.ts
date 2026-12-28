import * as THREE from 'three';
import { Heightfield } from './heightfield';
import { fromPit, PIT, pitRadius } from './moonpit';
import { SMALLEST_BOULDER } from './moonrocks';
import type { MoonTerrain } from './moonscape';
import { createShaft } from './moonshaft';
import { NOISE_GLSL } from './noise';
import { COVER_ORDER, createRocks, gatherRocks, rockBulk } from './rocks';
import type { RockLayer, RockSetting } from './rocks';
import type { ViewWedge } from './scatter';

// ============================================================
// 月の地面にある物。根拠は docs/03_surface-objects.md
// ============================================================

// 地形の側から受け取るもの
export interface MoonGround {
  field: Heightfield;
  terrain: MoonTerrain;
  toSun: THREE.Vector3;
  uniforms: Record<string, THREE.IUniform>;
  ground: string; // 頂点シェーダ: drawnGroundGlsl()
  near: number;   // nearReach()
  light: string;  // 画素シェーダ: vec3 moonLight(vec3 N, vec3 V, float sunlit)
  color: string;  // 画素シェーダ: vec3 groundColor(vec2 at, vec3 V, float open, bool pitted)
}

export interface MoonObjects {
  group: THREE.Group;
  follow(position: THREE.Vector3, view: ViewWedge, lite: boolean): void;
  heightAt(x: number, z: number): number; // 地面に、機体より高い岩と縦孔を合わせた高さ
  keepOffWalls(pos: THREE.Vector3): void; // 縦孔の中では、壁の手前まで押し戻す
}

function sstep(edge0: number, edge1: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function createMoonRocks(moon: MoonGround): RockLayer[] {
  const { boulders } = moon.terrain;
  const { size } = moon.field;

  const setting: RockSetting = {
    uniforms: moon.uniforms,
    toSun: moon.toSun,
    near: moon.near,
    ground: /* glsl */ `
      ${moon.ground}
      uniform sampler2D uRelief;
      // x=日の当たる割合, y=地面の反射率
      vec2 rockSite(vec2 p) {
        return textureLod(uRelief, (cameraPosition.xz + p) / uSize + 0.5 / vec2(textureSize(uRelief, 0)), 0.0).ba;
      }
    `,
    light: /* glsl */ `
      ${moon.light}
      // 岩は周りの砂より明るい。上を向いた面と裾には砂がかぶる
      vec3 rockColor(vec3 N, float grain) {
        float stone = mix(0.40, 0.56, fract(vRandom * 91.0)) * (1.0 + 0.3 * grain);
        float dust = 0.6 * smoothstep(0.6, 0.97, N.y + 0.2 * grain) + 0.4 * (1.0 - smoothstep(0.0, 0.3, vAbove));
        return mix(stone, vSite.y, dust) * moonLight(N, normalize(-vRel), vSite.x) * (0.7 + 0.3 * smoothstep(-0.1, 0.4, vAbove));
      }
    `,
    shade: /* glsl */ `
      ${moon.light}
      ${moon.color}
      // 影の中の小クレーターまで見えるのは、大きな岩の広い影だけ
      vec3 shadedGround() { return groundColor(cameraPosition.xz + vRel.xz, normalize(-vRel), 0.0, LARGEST > 4.0); }
    `,
  };

  // 直径 d0〜d1 の岩を、タイルごとに引けるようにする
  const listed = (d0: number, d1: number, tile: number, range: number, capacity: number, facets: number[], detail: number[]) => {
    const side = size / tile;
    const inTile: number[][] = Array.from({ length: side * side }, () => []);
    for (let i = 0; i < boulders.length; i += 4) {
      if (boulders[i + 2] < d0 || boulders[i + 2] >= d1) continue;
      inTile[Math.floor(boulders[i + 1] / tile) * side + Math.floor(boulders[i] / tile)].push(i);
    }
    return createRocks(setting, {
      tile, range, capacity, facets, detail, salt: 0, period: size, largest: d1,
      fill(x0, z0, _rand, put) {
        for (const i of inTile[(z0 / tile) * side + x0 / tile]) {
          put(boulders[i] - x0, boulders[i + 1] - z0, boulders[i + 2], boulders[i + 3]);
        }
      },
    });
  };

  // 2m以上の岩の込み具合(1m²あたりの数)。それより小さな岩も、大きな岩の多い所ほど多い
  const crowd = new Heightfield(256, size);
  for (let i = 0; i < boulders.length; i += 4) {
    const col = Math.round(boulders[i] / crowd.cell) & 255;
    const row = Math.round(boulders[i + 1] / crowd.cell) & 255;
    crowd.data[row * 256 + col] += 1 / crowd.cell ** 2;
  }
  for (const step of [1, 256]) {
    const from = crowd.data.slice();
    for (let k = 0; k < from.length; k++) {
      const at = Math.floor(k / step) & 255;
      const line = k - at * step;
      crowd.data[k] = (from[line + ((at + 255) & 255) * step] + 2 * from[k] + from[line + ((at + 1) & 255) * step]) / 4;
    }
  }

  const POWER = 2.1; // 2m未満では、個数の増え方がやや緩くなる
  const strewn = (d0: number, d1: number, tile: number, range: number, capacity: number, facets: number[], detail: number[], salt: number) =>
    createRocks(setting, {
      tile, range, capacity, facets, detail, salt, period: size, largest: d1,
      fill(x0, z0, rand, put) {
        const most = (SMALLEST_BOULDER / d0) ** POWER;
        const least = (SMALLEST_BOULDER / d1) ** POWER;
        const patch = 16; // 込み具合を調べる細かさ
        for (let z = 0; z < tile; z += patch) {
          for (let x = 0; x < tile; x += patch) {
            // 岩だらけの所では、細かな岩が多くなりすぎて重くなるので頭打ちにする
            const density = Math.min(crowd.at(x0 + x + patch / 2, z0 + z + patch / 2), 0.012) + 0.00007;
            for (let n = Math.floor(density * patch * patch * (most - least) + rand()); n > 0; n--) {
              const px = x + rand() * patch;
              const pz = z + rand() * patch;
              if (Math.hypot(...fromPit(x0 + px, z0 + pz, size)) < PIT.radius + 6) continue;
              put(px, pz, SMALLEST_BOULDER / (most - rand() * (most - least)) ** (1 / POWER), rand());
            }
          }
        }
      },
    });

  return [
    strewn(0.25, 0.5, 16, 60, 24000, [1, 0], [32], 11),
    strewn(0.5, 1, 16, 150, 24000, [2, 1, 0], [16, 96], 12),
    strewn(1, 2, 32, 400, 24000, [3, 2, 1, 0], [32, 64, 160], 13),
    listed(2, 4, 64, 900, 9000, [3, 2, 1, 0], [64, 128, 320]),
    listed(4, 8, 128, 2000, 5000, [5, 3, 1, 0], [128, 256, 640]),
    listed(8, 25, 256, 4000, 2000, [8, 4, 2, 1], [256, 768, 1280]),
  ];
}

// ---- 岩が転がった跡 -------------------------------------------------------
// 斜面を転がり落ちた岩は、弾みながら砂に溝を残し、その先端で止まっている。
// 地面の模様を消さないよう、溝を彫った場合と彫らない場合の明るさの比を、下の地面に掛ける
function createTracks(moon: MoonGround): THREE.Mesh {
  const { tracks } = moon.terrain;
  const across = [-1, -0.75, -0.45, 0, 0.45, 0.75, 1];
  const position: number[] = [];
  const strip: number[] = [];
  const anchor: number[] = [];
  const side: number[] = [];
  const index: number[] = [];
  for (let from = 0; from < tracks.length;) {
    let to = from + 4;
    while (to < tracks.length && tracks[to + 2] > 0) to += 4;
    const length = tracks[to - 2];
    const seed = (from * 0.618) % 50;
    for (let i = from; i < to; i += 4) {
      const a = Math.max(from, i - 4);
      const b = Math.min(to - 4, i + 4);
      const l = Math.hypot(tracks[b] - tracks[a], tracks[b + 1] - tracks[a + 1]);
      const nx = -(tracks[b + 1] - tracks[a + 1]) / l;
      const nz = (tracks[b] - tracks[a]) / l;
      const half = tracks[i + 3] * 0.8; // 溝の両脇に盛り上がった砂まで含めた幅の半分
      const first = position.length / 3;
      for (const u of across) {
        position.push(tracks[i] - tracks[from] + nx * u * half, tracks[i + 1] - tracks[from + 1] + nz * u * half, half);
        strip.push(u, tracks[i + 2], length, seed);
        anchor.push(tracks[from], tracks[from + 1]);
        side.push(nx, nz);
      }
      if (i + 4 >= to) continue;
      for (let k = 0; k + 1 < across.length; k++) {
        const p = first + k;
        const q = p + across.length;
        index.push(p, p + 1, q, p + 1, q + 1, q);
      }
    }
    from = to;
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  shape.setAttribute('strip', new THREE.Float32BufferAttribute(strip, 4));
  shape.setAttribute('anchor', new THREE.Float32BufferAttribute(anchor, 2));
  shape.setAttribute('side', new THREE.Float32BufferAttribute(side, 2));
  shape.setIndex(index);

  const mesh = new THREE.Mesh(shape, new THREE.ShaderMaterial({
    uniforms: moon.uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 strip; // 幅方向の位置 -1..1, 転がった距離, 全長, 乱数
      attribute vec2 anchor;
      attribute vec2 side;
      varying vec3 vRel;
      varying vec4 vStrip;
      varying vec3 vSide;
      ${moon.ground}
      void main() {
        vStrip = strip;
        vSide = vec3(side, position.z);
        vec2 start = anchor - cameraPosition.xz;
        start -= uSize * round(start / uSize); // 1周期の中で最も近いものを描く
        vec2 p = start + position.xy;
        vRel = vec3(p.x, drawnGround(p).x - cameraPosition.y, p.y);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel * (1.0 - min(0.02, 2.0 / length(vRel) + 0.002)), 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uRelief;
      uniform float uSize;
      uniform float uSlopeRange;
      varying vec3 vRel;
      varying vec4 vStrip;
      varying vec3 vSide;
      ${moon.light}
      ${NOISE_GLSL}
      // 弾んだ所は深く、転がりの遅くなった先のほうは一様な溝になる
      float dent(float s) {
        float hop = 0.5 + 0.5 * cos(s / vSide.z * 2.2 + vStrip.w + 2.6 * sin(s * 0.031 + vStrip.w) + 1.1 * sin(s * 0.11));
        return mix(0.25 + hop * hop, 0.75, smoothstep(0.25, 0.7, s / vStrip.z));
      }
      void main() {
        vec2 ground = cameraPosition.xz + vRel.xz;
        vec4 relief = texture2D(uRelief, ground / uSize + 0.5 / vec2(textureSize(uRelief, 0)));
        vec2 slope = (relief.rg * 2.0 - 1.0) * uSlopeRange;
        float u = vStrip.x + 0.10 * snoise(vec3(ground * 0.22, vStrip.w));
        float t = abs(u);
        float half_ = vSide.z;
        float depth = 0.26 * half_ * dent(vStrip.y);
        // 断面: 中央がくぼみ、両脇に押しのけられた砂が盛り上がる
        float steep = t < 0.62 ? 2.0 * t / (0.62 * 0.62) : 0.95 * cos((min(t, 1.0) - 0.62) * 8.267);
        float hollow = t < 0.62 ? t * t / (0.62 * 0.62) - 1.0 : 0.0;
        vec2 along = vec2(vSide.y, -vSide.x);
        vec2 cut = vSide.xy * sign(u) * steep * depth / half_
          + along * hollow * 0.26 * half_ * (dent(vStrip.y + 0.5) - dent(vStrip.y - 0.5));
        float seen = (1.0 - smoothstep(0.86, 1.0, t)) * smoothstep(0.0, 14.0, vStrip.y) * (1.0 - smoothstep(1800.0, 2600.0, length(vRel)));
        vec3 V = normalize(-vRel);
        vec3 before = moonLight(normalize(vec3(-slope.x, 1.0, -slope.y)), V, relief.b);
        slope += cut * seen;
        vec3 after = moonLight(normalize(vec3(-slope.x, 1.0, -slope.y)), V, relief.b);
        gl_FragColor = vec4(0.5 * after / before, 1.0); // 合成で2倍になるので、1を超える明るさも表せる
      }
    `,
    blending: THREE.CustomBlending,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.SrcColorFactor,
    blendSrcAlpha: THREE.ZeroFactor, // 画面の不透明度は1のまま保つ
    blendDstAlpha: THREE.OneFactor,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  mesh.renderOrder = COVER_ORDER;
  mesh.frustumCulled = false;
  return mesh;
}

// ---- 当たり判定 -----------------------------------------------------------
// 機体は地面から5mまで下がれるので、それに届く高さの岩は地面の盛り上がりとして扱い、上を越えさせる
function createObstacles(moon: MoonGround): (x: number, z: number) => number {
  const { boulders } = moon.terrain;
  const { size } = moon.field;
  const cell = 64;
  const side = size / cell;
  const skirt = 12; // 岩の手前から持ち上がり始める距離
  const near = new Map<number, number[]>();
  for (let i = 0; i < boulders.length; i += 4) {
    const [x, z, d, random] = boulders.subarray(i, i + 4);
    const bulk = rockBulk(random);
    const top = bulk.top * d;
    if (top < 3.5) continue;
    const reach = bulk.reach * d;
    const outer = reach + skirt;
    for (let j = Math.floor((z - outer) / cell); j * cell <= z + outer; j++) {
      for (let k = Math.floor((x - outer) / cell); k * cell <= x + outer; k++) {
        const key = ((j + side) % side) * side + ((k + side) % side);
        if (!near.has(key)) near.set(key, []);
        near.get(key)!.push(x, z, reach, top);
      }
    }
  }
  const mod = (v: number) => ((v % size) + size) % size;
  const apart = (a: number, b: number) => a - b - size * Math.round((a - b) / size);
  return (x, z) => {
    const list = near.get(Math.floor(mod(z) / cell) * side + Math.floor(mod(x) / cell));
    let rise = 0;
    if (list) {
      for (let i = 0; i < list.length; i += 4) {
        const away = Math.hypot(apart(x, list[i]), apart(z, list[i + 1]));
        rise = Math.max(rise, list[i + 3] * (1 - sstep(list[i + 2], list[i + 2] + skirt, away)));
      }
    }
    return rise;
  };
}

export function createMoonObjects(moon: MoonGround): MoonObjects {
  const { field } = moon;
  const group = new THREE.Group();
  const rocks = gatherRocks(createMoonRocks(moon), 2);
  const shaft = createShaft(moon);
  group.add(rocks.group, createTracks(moon), shaft.group);
  const obstacleAt = createObstacles(moon);
  const rim = field.at(PIT.x, PIT.z); // 垂直な穴の縁の高さ

  return {
    group,
    follow(position, view, lite) {
      rocks.follow(position, view, lite);
      const [x, z] = fromPit(position.x, position.z, field.size);
      shaft.follow(-x, -z, rim, position.y);
    },
    heightAt(x, z) {
      const [dx, dz] = fromPit(x, z, field.size);
      if (Math.hypot(dx, dz) < pitRadius(Math.atan2(dz, dx))) return rim - PIT.depth;
      return field.at(x, z) + obstacleAt(x, z);
    },
    keepOffWalls(pos) {
      const [dx, dz] = fromPit(pos.x, pos.z, field.size);
      const away = Math.hypot(dx, dz);
      // この範囲の地面は縁より低くならないので、縁から5mより低い機体は穴の中にいる
      if (away > PIT.funnel * 2 || pos.y > rim + 5) return;
      const room = pitRadius(Math.atan2(dz, dx)) - 8 * (1 - sstep(rim, rim + 5, pos.y));
      if (away <= room) return;
      pos.x += dx * (room / away - 1);
      pos.z += dz * (room / away - 1);
    },
  };
}
