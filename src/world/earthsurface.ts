import * as THREE from 'three';
import { earthAir, seaWater } from '../atmosphere';
import { CARPET_GLSL, colonyRise, CORAL_GLSL, createCorals } from './corals';
import { createDrift } from './drift';
import { Heightfield } from './heightfield';
import { createHeights, createImage } from './images';
import { createNestedGrid, periodicGridGlsl, placeLevels } from './nestedgrid';
import { bakedNoise, BAKED_NOISE_GLSL } from './noise';
import type { SharedUniforms } from './planets';
import { createPlumes } from './plumes';
import { ViewWedge } from './scatter';
import { createSeaLife } from './sealife';
import { buildSeaTerrain, COLONY, ISLAND, nearestCopy, REEF, SEA_SIZE, SEA_SLOPE_RANGE, VENTS } from './seascape';
import type { SeaTerrain } from './seascape';
import { createSeaWater, DRIFT_ORDER, NET_GLSL, PLUME_ORDER, SEA_GLSL, SKY_ORDER, WATER_ORDER } from './seawater';
import { loudness, LOW_CEILING, SHORT_RANGE } from './surface';
import type { Surface } from './surface';
import { createVents } from './vents';

// ============================================================
// 地球の海(フリーフライトの地表: FR-27)
//  - 高さ0の水面をはさんで、上は空、下は水深820mの海底まで続く。機体は水面を通り抜けてもぐれる
//  - 地形は月と同じ端のない周期地形。遠くは霞に、水の中は水の色に溶かして果てを隠す
// ============================================================

const CLIMATE = { celsius: 27.7, hpa: 1011.5, when: '9月の昼' }; // 小笠原・父島の、9月の平年値

const LEVELS = 5;
const HALF = 96; // 1段あたりの半径(セル数)

const GRID_GLSL = periodicGridGlsl(LEVELS);

// 海底と陸の色
const COLOR_GLSL = /* glsl */ `
uniform sampler2D uTerrain;
// 地点 at の反射率。N に面の向きを入れて返す。y は海面からの高さ
vec3 groundAlbedo(vec2 at, float y, out vec3 N) {
  vec4 t = texture2D(uTerrain, at / ${SEA_SIZE.toFixed(1)} + 0.5 / vec2(textureSize(uTerrain, 0)));
  vec2 slope = (t.rg - 128.0 / 255.0) * ${(2 * SEA_SLOPE_RANGE).toFixed(1)};
  float px = max(length(dFdx(at)), length(dFdy(at)));
  float land = smoothstep(-0.4, 0.6, y);
  float volcanic = max(smoothstep(0.35, 0.75, t.a), land * step(0.5, t.b));
  // 細かさは、地形の1周期で模様の端もつながる 1/256 の倍数にする
  vec4 n = noises(at * (5.0 / 256.0));
  vec4 fine = noises(at * (87.0 / 256.0));
  float close = 1.0 - smoothstep(0.02, 0.12, px);
  vec4 grain = close > 0.0 ? noises(at * (1357.0 / 256.0)) : vec4(0.0);

  // 大小の塊を重ねる。水の底では、高い所から順に砂の上へ顔を出す。読む位置を揺らして、塊の輪郭を不ぞろいにする
  vec2 wobble = 0.7 * fine.xy + 0.05 * close * grain.xy;
  vec4 small = carpet(at + wobble, vec2(780.0, 215.0));
  vec4 large = carpet(at + 1.5 * wobble + 1.5 * n.zw, vec2(190.0, -61.0));
  float lump = 0.4 * small.z + 0.6 * large.z;
  float rock = smoothstep(0.40, 0.56, t.b + 0.55 * (lump - 0.5) + 0.3 * n.x);
  rock = max(rock, land * step(0.5, t.b));

  vec3 sand = mix(vec3(0.68, 0.59, 0.44), vec3(0.058, 0.054, 0.051), smoothstep(0.35, 0.75, t.a));
  // 深い海底には、プランクトンの殻などの細かな泥が積もる
  sand = mix(sand, vec3(0.31, 0.26, 0.19), smoothstep(150.0, 420.0, -y) * (1.0 - smoothstep(0.55, 0.85, t.a)));
  sand *= 1.0 + 0.25 * n.y + 0.16 * fine.x + 0.3 * close * grain.x;

  // 溶岩と、酸化して赤くなった火山灰。火口のまわりは硫黄で黄色い
  vec3 lava = mix(vec3(0.050, 0.046, 0.044), vec3(0.115, 0.066, 0.046), smoothstep(0.0, 0.4, n.z + 0.5 * n.w) * smoothstep(12.0, 60.0, y));
  lava = mix(lava, vec3(0.30, 0.27, 0.15), smoothstep(0.18, 0.5, n.x + 0.5 * fine.y) * smoothstep(130.0, 240.0, y) * 0.7);
  lava *= mix(0.4, 1.2, smoothstep(0.0, 0.55, 0.45 * large.z + 0.55 * small.z)) + 0.35 * fine.z + 0.3 * close * grain.y;
  // 深い所の溶岩には、上を向いた面から泥がかぶる
  lava = mix(lava, vec3(0.20, 0.17, 0.13), smoothstep(60.0, 300.0, -y) * smoothstep(0.35, 0.95, large.z + 0.5 * n.y) * (0.75 - 0.6 * smoothstep(0.80, 0.95, t.a)));
  if (y < ${(VENTS.y + 40).toFixed(1)}) {
    // 熱水のしみ出す所は、鉄さび色の沈殿物と、白い微生物のマットに覆われる
    float warm = 1.0 - smoothstep(15.0, 150.0, length(at - vec2(${VENTS.x.toFixed(1)}, ${VENTS.z.toFixed(1)})) + 70.0 * n.x);
    lava = mix(lava, vec3(0.27, 0.125, 0.045), 0.8 * warm * smoothstep(-0.05, 0.3, n.y + 0.5 * fine.x));
    lava = mix(lava, vec3(0.62, 0.60, 0.53), warm * smoothstep(0.12, 0.34, n.w + 0.55 * fine.y));
  }

  // 礁の地肌。小さなサンゴと、岩を覆う石灰藻(薄紅色)や海藻が入りまじる
  vec3 reef = mix(vec3(0.17, 0.125, 0.085), vec3(0.30, 0.17, 0.165), smoothstep(-0.1, 0.35, fine.y + 0.6 * n.w));
  reef = mix(reef, vec3(0.10, 0.115, 0.045), smoothstep(0.05, 0.4, fine.z + 0.5 * n.z));
  reef = mix(reef, coralColor(small.w), 0.75 * step(0.45, fract(small.w * 7.3)) * smoothstep(0.1, 0.4, small.z));
  // 日の光の届かない所では、サンゴの代わりに岩が出る
  reef = mix(reef, vec3(0.20, 0.18, 0.15), smoothstep(90.0, 175.0, -y));
  reef *= 1.5 * mix(0.25, 1.0, smoothstep(0.0, 0.5, small.z)) * mix(0.3, 1.0, smoothstep(0.0, 0.55, large.z)) * (1.0 + 0.4 * fine.w + 0.9 * close * grain.z);

  vec2 bump = small.xy * mix(0.5, 0.25, volcanic) * (1.0 - smoothstep(0.1, 0.6, px)) + large.xy * mix(0.55, 0.3, land);
  bump = mix(0.35 * fine.zw, bump, rock) + 0.35 * close * grain.zw;
  N = normalize(vec3(-slope - bump, 1.0).xzy);
  vec3 albedo = mix(sand, mix(reef, lava, volcanic), rock);
  // 波に洗われる所は、ぬれて黒っぽい
  return albedo * mix(1.0, 0.62, smoothstep(1.6, 0.5, y));
}
`;

function createFloorMaterial(uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vGround;
      varying vec3 vRel;
      ${GRID_GLSL}
      void main() {
        level = int(position.y);
        ivec2 g = ivec2(position.xz);
        vec2 at = gridOrigin() + position.xz * gridSpacing();
        float h = morphedHeight(g, morphAmount(at, gridSpacing() * ${HALF.toFixed(1)}));
        h -= 300.0 * smoothstep(4600.0, 6000.0, length(at)); // 島が果てで切れて見えないよう、遠くでは海に沈める
        vGround = cameraPosition.xz + at;
        vRel = vec3(at.x, h - cameraPosition.y, at.y);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vGround;
      varying vec3 vRel;
      uniform float uSight;
      ${SEA_GLSL}
      ${NET_GLSL}
      ${BAKED_NOISE_GLSL}
      ${CARPET_GLSL}
      ${CORAL_GLSL}
      ${COLOR_GLSL}
      void main() {
        float y = cameraPosition.y + vRel.y;
        // 底が見えないほど深いか遠ければ、水の色だけで足りる
        bool wet = fromWater(vRel);
        if (wet ? dot(vRel, vRel) > uSight * uSight : y < -60.0) {
          vec3 dir = normalize(vRel);
          gl_FragColor = vec4(develop(wet ? waterGlow(dir) : openSea(dir)), 1.0);
          return;
        }
        vec3 N;
        vec3 albedo = groundAlbedo(vGround, y, N);
        gl_FragColor = vec4(seen(albedo, N, vRel, y < 0.0 ? lightNet(vGround, -y) : 1.0), 1.0);
      }
    `,
  });
}

// 空と、水の中の果て。いちばん奥に描く
function createSky(uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vRel;
      void main() {
        vRel = position;
        gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0)).xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vRel;
      uniform float uTime;
      ${SEA_GLSL}
      ${BAKED_NOISE_GLSL}
      void main() {
        vec3 dir = normalize(vRel);
        bool wet = fromWater(vRel);
        if (wet || dir.y < 0.0) {
          gl_FragColor = vec4(develop(wet ? waterGlow(dir) : openSea(dir)), 1.0);
          return;
        }
        vec3 light = skyLight(dir);
        float s = max(dot(dir, SUN), 0.0);
        light += vec3(14.0, 13.0, 11.0) * smoothstep(0.99985, 0.99995, s);
        // 貿易風の海に浮かぶ、底の平らな小さい積雲
        if (dir.y > 0.012) {
          vec2 p = dir.xz / (dir.y + 0.16) * 1.15 + uTime * vec2(-0.002, 0.0004);
          vec4 big = noises(p);
          vec4 puff = noises(p * 3.1 + 0.35 * big.zw);
          float thick = big.x + 0.5 * big.y + 0.30 * puff.x + 0.12 * puff.y - 0.30;
          float cloud = smoothstep(0.0, 0.22, thick) * smoothstep(0.015, 0.11, dir.y);
          vec4 ahead = noises(p + SUN.xz * 0.10); // 日の側に厚みがあるほど陰になる
          float shade = smoothstep(-0.15, 0.55, ahead.x + 0.5 * ahead.y + 0.25 * puff.x - 0.22);
          vec3 white = mix(vec3(1.25, 1.21, 1.13), vec3(0.50, 0.58, 0.70), shade);
          light = mix(light, mix(skyLight(vec3(dir.x, 0.0, dir.z)), white, smoothstep(0.02, 0.30, dir.y)), 0.94 * cloud);
        }
        gl_FragColor = vec4(develop(light), 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const sky = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), material);
  sky.frustumCulled = false; // 頂点はシェーダで動かす
  return sky;
}

// 火口から昇る湯気。貿易風で西(-x)へ流される
function createSteam(field: Heightfield, uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
  const sources = [[-70, 40, 1], [60, -50, 0.75], [20, 110, 0.6]].map(([x, z, size]) => ({ x, y: field.at(ISLAND.x + x, ISLAND.z + z), z, size }));
  return createPlumes(sources, {
    puffs: 13, rise: 430, seconds: 70, start: 16, spread: 0.2, drift: [-0.75, 0.2], albedo: [0.92, 0.92, 0.92], opacity: 0.6, haze: 0.62, sight: 4000,
  }, uniforms);
}

function createScenery(terrain: SeaTerrain, placement: THREE.Vector4[], sight: THREE.IUniform<number>, time: THREE.IUniform<number>, ground: THREE.BufferGeometry) {
  const field = new Heightfield(terrain.n, terrain.size, terrain.height);
  const water = createSeaWater(terrain, time);
  const uniforms = {
    ...water.uniforms,
    uHeight: { value: createHeights(terrain.height) },
    uPlacement: { value: placement },
    uCell: { value: field.cell },
    uTerrain: { value: createImage(terrain.texels, 2) },
    uCarpet: { value: createImage(terrain.carpet, 2) },
    uNoise: { value: bakedNoise() },
    uSight: sight,
  };
  const floor = new THREE.Mesh(ground, [createFloorMaterial(uniforms)]);
  floor.frustumCulled = false; // 頂点はシェーダで動かす
  const sky = createSky(uniforms);
  sky.renderOrder = SKY_ORDER;
  water.mesh.renderOrder = WATER_ORDER;
  const corals = createCorals(field, terrain, uniforms);
  const life = createSeaLife(field, terrain, uniforms);
  const vents = createVents(field, uniforms);
  const steam = createSteam(field, uniforms);
  vents.smoke.renderOrder = steam.renderOrder = PLUME_ORDER;
  const drift = createDrift(uniforms, time);
  for (const points of drift.group.children) points.renderOrder = DRIFT_ORDER;
  return { field, water, corals, life, vents, steam, drift, meshes: [floor, corals.group, life.group, vents.group, sky, water.mesh, vents.smoke, steam, drift.group] };
}

export function createEarthSurface(shared: SharedUniforms): Surface {
  const group = new THREE.Group();
  const grid = createNestedGrid(LEVELS, HALF);
  const view = new ViewWedge();
  const placement = Array.from({ length: LEVELS }, () => new THREE.Vector4());
  const sight = { value: 100 };
  let scenery: ReturnType<typeof createScenery> | null = null;
  let loading = false;
  const receive = (terrain: SeaTerrain) => {
    scenery = createScenery(terrain, placement, sight, shared.uTime, grid.geometry);
    group.add(...scenery.meshes);
  };

  return {
    id: 'sea',
    kind: 'earth',
    ceiling: LOW_CEILING,
    cruise: 0,
    range: SHORT_RANGE,
    label: '地球の海',
    group,
    sunDir: null,
    sea: true,
    landmarks: [
      { name: '巨大サンゴ', pos: new THREE.Vector3(COLONY.x, COLONY.y + 2, COLONY.z), from: new THREE.Vector3(COLONY.x - 21, -5.5, COLONY.z + 24) },
      { name: '火山島', pos: new THREE.Vector3(ISLAND.x, 120, ISLAND.z), from: new THREE.Vector3(ISLAND.x - 1250, 330, ISLAND.z - 700) },
      { name: '熱水噴出孔', pos: new THREE.Vector3(VENTS.x, VENTS.y + 24, VENTS.z), from: new THREE.Vector3(VENTS.x + 36, VENTS.y + 22, VENTS.z + 26) },
    ],
    get ready() {
      return scenery !== null;
    },
    prepare() {
      if (loading) return;
      loading = true;
      const worker = new Worker(new URL('./seascape.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<SeaTerrain>) => {
        worker.terminate();
        receive(e.data);
      };
      worker.onerror = () => {
        worker.terminate();
        receive(buildSeaTerrain());
      };
    },
    heightAt(x, z) {
      return scenery ? scenery.field.at(x, z) + colonyRise(x, z) : 0;
    },
    wrap(pos) {
      pos.x -= SEA_SIZE * Math.round(pos.x / SEA_SIZE);
      pos.z -= SEA_SIZE * Math.round(pos.z / SEA_SIZE);
    },
    keepOffWalls(pos) {
      scenery?.vents.keepOff(pos);
    },
    // サンゴ礁と火山島がそろって見え、真下に熱水噴出孔がある位置
    spawn() {
      return { pos: new THREE.Vector3(VENTS.x, 190, VENTS.z), look: new THREE.Vector3(VENTS.x + 1500, 0, VENTS.z - 180) };
    },
    follow(camera, _touring, detail) {
      const { position } = camera;
      const lite = detail === 'lite';
      view.update(camera, detail !== 'full');
      if (!scenery) return;
      const { field, water, corals, life, vents, steam, drift } = scenery;
      water.update(camera, view, shared.uTime.value);
      sight.value = water.sight;
      grid.aim(view, water.submerged);
      placeLevels(placement, field.cell, position);
      corals.follow(position, view, lite);
      life.follow(position, view, lite);
      vents.follow(position, view);
      const { x, z } = nearestCopy(ISLAND, position);
      steam.position.set(x, 0, z);
      steam.visible = !water.submerged;
      drift.follow(position, water.depth > 0, water.froth, lite);
    },
    hear(pos) {
      const from = (home: { x: number; z: number }, y: number) => {
        const { x, z } = nearestCopy(home, pos);
        return Math.hypot(pos.x - x, pos.y - y, pos.z - z);
      };
      return {
        waves: 1,
        reef: loudness(from(REEF, 0), REEF.a, 1400) * loudness(-pos.y, 30, 200),
        vent: loudness(from(VENTS, VENTS.y + 24), 20, 330),
        crater: loudness(from(ISLAND, 120), 200, 1800),
      };
    },
    sense: ({ y }) => (y < 0 ? seaWater(CLIMATE, -y) : earthAir(CLIMATE, y)),
  };
}
