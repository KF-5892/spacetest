import * as THREE from 'three';
import { createDustDevils } from './dustdevils';
import { seededRandom } from './heightfield';
import { COVER_ORDER, createRocks, gatherRocks, NUDGE, obstacleOf, riseOver } from './rocks';
import type { RockLayer, RockSetting } from './rocks';
import { Scatter } from './scatter';
import type { ViewWedge } from './scatter';

// ============================================================
// 火星の地面にある物(自由飛行だけで表示する)。根拠は docs/03_surface-objects.md
// ============================================================

// 地形の側から受け取るもの
export interface MarsGround {
  heightAt(x: number, z: number): number;
  canyonCenter(x: number, index: number): number;
  canyonSpacing: number;
  toSun: THREE.Vector3;
  time: THREE.IUniform<number>;
  uniforms: Record<string, THREE.IUniform>;
  ground: string; // 頂点シェーダ: drawnGroundGlsl()
  near: number;   // nearReach()
  light: string;  // 画素シェーダ: vec3 sunlight(float diff), vec3 hazed(vec3 col, vec3 ray)
  color: string;  // 画素シェーダ: vec3 groundColor(vec3 at, float slope)。noises() も使えるようになる
}

function sstep(edge0: number, edge1: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// なめらかな起伏。岩の多い所と少ない所、砂の吹きだまりなどの「むら」に使う(-1..1)
const waves = (() => {
  const rand = seededRandom(2012);
  return Array.from({ length: 7 }, (_, i) => {
    const angle = rand() * Math.PI * 2;
    const k = 0.7 + 0.45 * i;
    return { x: Math.cos(angle) * k, z: Math.sin(angle) * k, phase: rand() * Math.PI * 2 };
  });
})();
function patches(x: number, z: number, size: number): number {
  let sum = 0;
  for (const w of waves) sum += Math.sin(((x * w.x + z * w.z) / size) * 2 + w.phase);
  return sum / 4;
}

// 一辺 size の区画ごとに、尾根の砂の高さを調べる関数を作る。largest は置く岩の直径の最大。
// 返す関数は、(x, z) から半径 r の中で最も高い所を答える
type SandIn = (x0: number, z0: number, size: number, largest: number) => (x: number, z: number, r: number) => number;

function createMarsRocks(mars: MarsGround, rubble: (x: number, z: number) => number, sandIn: SandIn): RockLayer[] {
  const { heightAt, canyonCenter, canyonSpacing, toSun } = mars;

  // その場所の傾きと、周りに見上げる崖の急さ
  const lie = (x: number, z: number): { slope: number; cliff: number } => {
    const h = heightAt(x, z);
    const near = [heightAt(x + 28, z), heightAt(x - 28, z), heightAt(x, z + 28), heightAt(x, z - 28)];
    const far = [heightAt(x + 60, z), heightAt(x - 60, z), heightAt(x, z + 60), heightAt(x, z - 60)];
    return {
      slope: Math.hypot(near[0] - near[1], near[2] - near[3]) / 56,
      cliff: Math.max((Math.max(...near) - h) / 28, (Math.max(...far) - h) / 60),
    };
  };
  // 岩が地面を覆う割合。着陸機が降りた平地で1〜7%、崖の下では落石が積もって20%を超える
  const rockCover = (x: number, z: number): number => {
    const { slope, cliff } = lie(x, z);
    const field = sstep(0.1, 0.9, patches(x, z, 260));
    const cover = 0.015 + 0.055 * field + 0.2 * sstep(0.3, 0.8, cliff) + 0.07 * rubble(x, z);
    return cover * (1 - sstep(0.6, 0.95, slope)); // 急な崖の面には積もらない
  };

  const setting: RockSetting = {
    uniforms: mars.uniforms,
    toSun: mars.toSun,
    near: mars.near,
    ground: /* glsl */ `
      ${mars.ground}
      vec2 rockSite(vec2 p) { return vec2(0.0); }
    `,
    light: /* glsl */ `
      ${mars.light}
      // 玄武岩の暗い地肌に、上を向いた面ほど赤い塵が積もる。積もり方は岩ごとに違う
      vec3 rockColor(vec3 N, float grain) {
        vec3 stone = mix(vec3(0.27, 0.205, 0.17), vec3(0.47, 0.325, 0.24), fract(vRandom * 91.0)) * (1.0 + 0.35 * grain);
        float dust = smoothstep(0.35, 0.95, N.y + 0.25 * grain) * mix(0.1, 0.7, fract(vRandom * 57.0)) + 0.3 * (1.0 - smoothstep(0.0, 0.35, vAbove));
        vec3 col = mix(stone, vec3(0.70, 0.43, 0.27), dust);
        vec3 sky = sunlight(0.0);
        vec3 sun = sunlight(max(dot(N, uLightDir), 0.0)) - sky;
        vec3 bounce = vec3(0.24, 0.15, 0.10) * (0.5 - 0.5 * N.y); // 日の当たる地面からの照り返し
        float open = 0.5 + 0.5 * smoothstep(-0.1, 0.45, vAbove); // 地面に近い所ほど、空からの光は届きにくい
        return hazed(col * (sun + (sky + bounce) * open), vRel);
      }
    `,
    shade: /* glsl */ `
      ${mars.light}
      ${mars.color}
      vec3 shadedGround() {
        float slope = 1.0 - inversesqrt(1.0 + dot(vSlope, vSlope));
        return hazed(groundColor(cameraPosition + vRel, slope) * sunlight(0.0), vRel);
      }
    `,
  };

  // 砂の尾根に埋もれる岩と、影が尾根に掛かる岩は置かない
  const clear = (sand: ReturnType<SandIn>, x: number, z: number, d: number): boolean => {
    const r = 0.5 * d;
    const shade = r / toSun.y;
    return Math.max(sand(x, z, r), sand(x - toSun.x * shade, z - toSun.z * shade, r)) <= 0.1 + 0.1 * d;
  };

  const layer = (d0: number, d1: number, tile: number, cells: number, range: number, capacity: number, facets: number[], detail: number[], salt: number) =>
    createRocks(setting, {
      tile, range, capacity, facets, detail, salt, largest: d1,
      fill(x0, z0, rand, put) {
        const cell = tile / cells;
        const sand = sandIn(x0, z0, tile, d1);
        for (let j = 0; j < cells; j++) {
          for (let i = 0; i < cells; i++) {
            const k = rockCover(x0 + (i + 0.5) * cell, z0 + (j + 0.5) * cell);
            if (k < 0.003) continue;
            // 直径 D 以上の岩が覆う面積の割合 = k・exp(-q・D)。火星の着陸地点の岩を数えて得られた式(Golombek ほか)
            const q = 1.79 + 0.152 / k;
            const spread = 1 / d0 - 1 / d1;
            const tries = cell * cell * (4 / Math.PI) * k * q * spread * Math.exp(-q * d0);
            for (let n = Math.floor(tries + rand()); n > 0; n--) {
              const d = 1 / (1 / d0 - rand() * spread);
              if (rand() >= Math.exp(-q * (d - d0))) continue;
              const x = x0 + (i + rand()) * cell;
              const z = z0 + (j + rand()) * cell;
              const random = rand();
              if (clear(sand, x, z, d)) put(x - x0, z - z0, d, random);
            }
          }
        }
      },
    });

  // 谷の壁から落ちた、ひときわ大きな岩。軌道からの画像では、崖の下の岩の多い所で、直径5m以上の岩が地面の0.1〜3%を覆い、
  // 最大は20mほど
  const fallen = createRocks(setting, {
    tile: BOULDER_TILE, range: 2000, capacity: 500, facets: [6, 4, 2, 1], detail: [128, 384, 1024], salt: 5, largest: 20,
    fill(x0, z0, rand, put) {
      const index = Math.round((z0 + BOULDER_TILE / 2) / canyonSpacing);
      const cell = 32;
      const sand = sandIn(x0, z0, BOULDER_TILE, 20);
      for (let dz = 0; dz < BOULDER_TILE; dz += cell) {
        for (let dx = 0; dx < BOULDER_TILE; dx += cell) {
          const [x, z] = [x0 + dx + cell / 2, z0 + dz + cell / 2];
          if (Math.abs(z - canyonCenter(x, index)) > 230) continue;
          const crowd = 0.0011 * sstep(0.3, 0.8, lie(x, z).cliff) * sstep(-0.3, 0.5, patches(x, z, 110));
          for (let n = Math.floor(crowd * cell * cell + rand()); n > 0; n--) {
            const [px, pz] = [dx + rand() * cell, dz + rand() * cell];
            const d = 4 / (1 - rand() * (1 - 0.2 ** 4.5)) ** (1 / 4.5);
            const random = rand();
            const [ax, az] = [x0 + px, z0 + pz];
            if (Math.hypot(heightAt(ax + 5, az) - heightAt(ax - 5, az), heightAt(ax, az + 5) - heightAt(ax, az - 5)) > 6) continue;
            if (clear(sand, ax, az, d)) put(px, pz, d, random);
          }
        }
      }
    },
  });

  return [
    layer(0.2, 0.4, 16, 2, 60, 14000, [1, 0], [32], 4),
    layer(0.4, 0.8, 16, 1, 130, 12000, [2, 1, 0], [16, 64], 1),
    layer(0.8, 1.7, 32, 1, 340, 12000, [3, 2, 0], [32, 128], 2),
    layer(1.7, 4.0, 64, 2, 900, 6000, [4, 2, 1, 0], [64, 128, 320], 3),
    fallen,
  ];
}

const BOULDER_TILE = 128;

// 大きな岩を越えるために、地面をどれだけ持ち上げて扱うか
function createObstacles(boulders: Scatter): (x: number, z: number) => number {
  const reach = 24; // 最も大きな岩の端から、持ち上がり始める所まで
  return (x, z) => {
    let rise = 0;
    for (let tz = Math.floor((z - reach) / BOULDER_TILE); tz * BOULDER_TILE < z + reach; tz++) {
      for (let tx = Math.floor((x - reach) / BOULDER_TILE); tx * BOULDER_TILE < x + reach; tx++) {
        const items = boulders.itemsIn(tx, tz);
        for (let k = 0; k < items.length; k += 4) {
          const rock = obstacleOf(items[k + 2], items[k + 3]);
          if (rock) rise = Math.max(rise, riseOver(rock, Math.hypot(tx * BOULDER_TILE + items[k] - x, tz * BOULDER_TILE + items[k + 1] - z)));
        }
      }
    }
    return rise;
  };
}

// 地面にかぶせて、縁を地面の色に溶け込ませる物。頂点側は cover(位置, 地面からの高さ) を、
// 画素側は paint(色, 傾き, 濃さ) を最後に呼ぶ。縁は、地面に沈めると切り口が見えるので、わずかに浮かせたまま濃さを0にして消す
function createCover(scatter: Scatter, mars: MarsGround, vertex: string, fragment: string, shared = ''): THREE.Mesh[] {
  const material = new THREE.ShaderMaterial({
    uniforms: { ...mars.uniforms, uOrigin: scatter.origin },
    vertexShader: /* glsl */ `
      uniform vec2 uOrigin;
      varying vec3 vRel;
      varying vec2 vSlope;
      ${mars.ground}
      ${shared}
      void cover(vec2 p, float lift) {
        vec3 g = drawnGround(p);
        vSlope = g.yz;
        vRel = vec3(p.x, g.x + lift - cameraPosition.y, p.y);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.0);
      }
      ${vertex}
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vRel;
      varying vec2 vSlope;
      ${mars.light}
      ${mars.color}
      ${shared}
      void paint(vec3 col, vec2 slope, float amount) {
        vec2 s = vSlope + slope;
        vec3 N = normalize(vec3(-s.x, 1.0, -s.y));
        gl_FragColor = vec4(hazed(col * sunlight(max(dot(N, uLightDir), 0.0)), vRel), amount);
      }
      ${fragment}
    `,
    blending: THREE.CustomBlending, // 地面の直後に描くため、半透明の物とは別に扱う
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, // 画面の不透明度は1のまま保つ
    ...NUDGE,
  });
  return scatter.geometries.map((geometry) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = COVER_ORDER;
    mesh.frustumCulled = false; // 頂点はシェーダで動かす
    return mesh;
  });
}

// ---- 砂の尾根(メガリップル / TAR) ----------------------------------------
// 風で動く砂の尾根。谷底では、谷に沿って吹く風を横切る向きに、はしご段のように並ぶ
const RIPPLE_RANGE = 1700;

function createRipples(mars: MarsGround, boxwork: (x: number, z: number) => number): { meshes: THREE.Mesh[]; scatter: Scatter; sandIn: SandIn } {
  const { heightAt, canyonCenter, canyonSpacing } = mars;
  const strips = [[28, 10], [14, 4], [6, 2]].map(([along, across]) => new THREE.PlaneGeometry(2, 2, along, across).rotateX(-Math.PI / 2));
  // 谷の軸を横切る向き(cos, sin)
  const acrossCanyon = (x: number, index: number): [number, number] => {
    const slope = (canyonCenter(x + 5, index) - canyonCenter(x - 5, index)) / 10;
    const l = Math.hypot(1, slope);
    return [-slope / l, 1 / l];
  };
  const tile = 160;
  const scatter = new Scatter(strips, 8, {
    tile, range: RIPPLE_RANGE, detail: [160, 640], capacity: 5000, bulk: 60, salt: 21,
    fill(x0, z0, rand, put) {
      // 谷底: 15mおきに、谷を横切って並べる
      const index = Math.round((z0 + tile / 2) / canyonSpacing);
      const step = 15;
      for (let i = Math.ceil(x0 / step); i * step < x0 + tile; i++) {
        const x = i * step;
        const z = canyonCenter(x, index);
        if (z < z0 || z >= z0 + tile) continue; // 中心線の点を含むタイルだけが並べる
        const [ax, az] = acrossCanyon(x, index);
        const floor = heightAt(x, z);
        const edge = (side: number) => {
          let s = 20;
          while (s < 130 && heightAt(x + ax * s * side, z + az * s * side) < floor + 5) s += 10;
          return s - 16;
        };
        const from = -edge(-1);
        const to = edge(1);
        for (let s = from + rand() * 12; s < to - 18;) {
          const length = Math.min(38 + rand() * 62, to - s);
          const mid = s + length / 2;
          const shift = (rand() - 0.5) * 6;
          const height = 0.7 + 1.1 * rand();
          put(x + ax * mid - az * shift - x0, z + az * mid + ax * shift - z0, length, rand(), ax, az, 6.5 + height * 2, height);
          s += length * (0.86 + 0.2 * rand());
        }
      }
      // 平原: 砂の吹きだまりにだけ、低い尾根が群れる。風向きは一帯でそろう
      const [ux, uz] = [Math.cos(1.25), Math.sin(1.25)]; // 尾根の向き
      const [pu, pv] = [46, 17]; // 尾根に沿う向きと横切る向きの間隔
      const cu = (x0 + tile / 2) * ux + (z0 + tile / 2) * uz;
      const cv = -(x0 + tile / 2) * uz + (z0 + tile / 2) * ux;
      for (let b = Math.floor((cv - tile) / pv); b * pv < cv + tile; b++) {
        for (let a = Math.floor((cu - tile) / pu); a * pu < cu + tile; a++) {
          const u = (a + (b % 2 ? 0.5 : 0)) * pu;
          const v = b * pv;
          const x = u * ux - v * uz;
          const z = u * uz + v * ux;
          if (x < x0 || x >= x0 + tile || z < z0 || z >= z0 + tile) continue;
          const drift = sstep(0.62, 1.05, patches(x + 900, z - 400, 420));
          if (drift < 0.05 || Math.abs(z - canyonCenter(x, index)) < 230) continue;
          if ([-34, 0, 34].some((s) => boxwork(x + s * ux, z + s * uz) > 0)) continue; // 網目状の尾根には重ねない
          if (Math.hypot(heightAt(x + 12, z) - heightAt(x - 12, z), heightAt(x, z + 12) - heightAt(x, z - 12)) / 24 > 0.16) continue;
          const height = (0.5 + 0.9 * rand()) * (0.4 + 0.6 * drift);
          put(x - x0 + (rand() - 0.5) * 12, z - z0 + (rand() - 0.5) * 6, (30 + 38 * rand()) * (0.6 + 0.4 * drift), rand(), ux, uz, 6 + height * 3, height);
        }
      }
    },
  });
  const meshes = createCover(scatter, mars, /* glsl */ `
      attribute vec4 place;  // x, z, 長さ, 乱数
      attribute vec4 detail; // 尾根の向き(cos, sin), 幅, 高さ
      varying vec3 vStrip;       // x=尾根を横切る位置(-1..1), y=尾根の濃さ, z=その場所の幅
      flat varying vec3 vRidge;  // 尾根の向き, 高さ
      void main() {
        vec2 along = detail.xy;
        vec2 across = vec2(-along.y, along.x);
        vec2 center = uOrigin + place.xy;
        if (offscreen(center, place.z)) {
          gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
          return;
        }
        float fade = 1.0 - smoothstep(0.8, 1.0, length(center) / ${RIPPLE_RANGE.toFixed(1)});
        float taper = sqrt(max(0.0, 1.0 - position.x * position.x)) * fade;
        float seed = place.w * 6.2832;
        float bend = (sin(position.x * 2.4 + seed) + 0.4 * sin(position.x * 5.7 + seed * 3.0)) * min(0.4 * detail.z, 0.045 * place.z);
        float width = detail.z * (0.35 + 0.65 * taper);
        vec2 p = center + along * position.x * 0.5 * place.z + across * (position.z * 0.5 * width + bend);
        vStrip = vec3(position.z, taper, width);
        vRidge = vec3(along, detail.w);
        cover(p, pow(1.0 - abs(position.z), 1.35) * taper * detail.w + 0.05);
      }
    `, /* glsl */ `
      varying vec3 vStrip;
      flat varying vec3 vRidge;
      void main() {
        vec2 across = vec2(-vRidge.y, vRidge.x);
        float edge = max(1.0 - abs(vStrip.x), 0.0);
        // 断面の傾き: 裾はなだらかで、峰に近いほど急になる
        float steep = -sign(vStrip.x) * 2.7 * pow(edge, 0.35) * vRidge.z * vStrip.y / vStrip.z;
        // 斜面には、さらに細かな風紋が刻まれる
        vec2 at = vRel.xz + cameraPosition.xz;
        float fine = 1.0 - smoothstep(0.12, 0.5, max(length(dFdx(vRel)), length(dFdy(vRel))));
        if (fine > 0.0) steep += 0.12 * fine * sin(dot(at, across) * 7.0 + 2.8 * noises(at * 0.3).r);
        vec3 sand = mix(vec3(0.76, 0.52, 0.35), vec3(0.93, 0.69, 0.48), smoothstep(0.25, 1.0, edge));
        paint(sand, steep * across, smoothstep(0.02, 0.42, edge) * smoothstep(0.0, 0.5, vStrip.y));
      }
    `);
  const sandIn: SandIn = (x0, z0, size, largest) => {
    const spare = 14 + 1.5 * largest; // 尾根の曲がりと幅の半分に、岩と影の広がりを足した余裕
    const reach = 50 + spare; // 最も長い尾根の半分に、余裕を足した長さ
    const near: number[] = [];
    for (let tz = Math.floor((z0 - reach) / tile); tz * tile < z0 + size + reach; tz++) {
      for (let tx = Math.floor((x0 - reach) / tile); tx * tile < x0 + size + reach; tx++) {
        const items = scatter.itemsIn(tx, tz);
        for (let k = 0; k < items.length; k += 8) {
          const x = tx * tile + items[k];
          const z = tz * tile + items[k + 1];
          const apart = size / 2 + items[k + 2] / 2 + spare;
          if (Math.abs(x - x0 - size / 2) < apart && Math.abs(z - z0 - size / 2) < apart) near.push(x, z, ...items.slice(k + 2, k + 8));
        }
      }
    }
    // 上の頂点シェーダと同じ形
    return (x, z, r) => {
      let sand = 0;
      for (let k = 0; k < near.length; k += 8) {
        const [dx, dz, length] = [x - near[k], z - near[k + 1], near[k + 2]];
        const [ax, az, breadth, height] = [near[k + 4], near[k + 5], near[k + 6], near[k + 7]];
        const along = dx * ax + dz * az;
        const u = (Math.sign(along) * Math.max(0, Math.abs(along) - r)) / (0.5 * length);
        if (Math.abs(u) >= 1) continue;
        const taper = Math.sqrt(1 - u * u);
        const seed = near[k + 3] * 6.2832;
        const bend = (Math.sin(u * 2.4 + seed) + 0.4 * Math.sin(u * 5.7 + seed * 3)) * Math.min(0.4 * breadth, 0.045 * length);
        const aside = Math.max(0, Math.abs(dz * ax - dx * az - bend) - r);
        const edge = 1 - aside / (0.5 * breadth * (0.35 + 0.65 * taper));
        if (edge > 0) sand = Math.max(sand, edge ** 1.35 * taper * height);
      }
      return sand;
    };
  };
  return { meshes, scatter, sandIn };
}

// ---- 網目状の尾根(ボックスワーク) ----------------------------------------
// 地下水が割れ目に残した鉱物が、周りの岩より硬かったために削り残された尾根。くぼみには暗い砂がたまる
const BOX_PITCH = 17;      // 尾根から尾根まで。くぼみの幅は12m、尾根の幅は5mほど
const BOX_RANGE = 1300;
const BOX_SPACING = 2800;  // 網目の一帯を探す間隔

interface BoxField { x: number; z: number; radius: number; seed: number }
type Boxwork = { meshes: THREE.Mesh[]; scatter: Scatter; at(x: number, z: number): number; fieldAt(x: number, z: number): BoxField | null };

// 六角形の区画1つぶん。x=辺に沿う位置0..1, y=中心0..縁1, z=何番目の辺か
function createCell(rings: number[], steps: number): THREE.BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  for (let side = 0; side < 6; side++) {
    const first = position.length / 3;
    for (const r of rings) for (let k = 0; k <= steps; k++) position.push(k / steps, r, side);
    for (let r = 0; r + 1 < rings.length; r++) {
      for (let k = 0; k < steps; k++) {
        const a = first + r * (steps + 1) + k;
        const b = a + steps + 1;
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  shape.setIndex(index);
  return shape;
}

function createBoxwork(mars: MarsGround): Boxwork {
  const { heightAt, canyonCenter, canyonSpacing } = mars;
  // 広い区画ごとに、谷から離れた平らな所を1か所選ぶ
  const fields = new Map<string, BoxField | null>();
  const fieldIn = (i: number, j: number): BoxField | null => {
    const key = `${i},${j}`;
    let field = fields.get(key);
    if (field !== undefined) return field;
    field = null;
    const rand = seededRandom(Math.imul(i, 7919) ^ Math.imul(j, 104729) ^ 77);
    let best = 0.12;
    for (let n = 0; n < 24; n++) {
      const x = (i + 0.15 + 0.7 * rand()) * BOX_SPACING;
      const z = (j + 0.15 + 0.7 * rand()) * BOX_SPACING;
      const radius = 190 + 130 * rand();
      const seed = rand();
      if (Math.abs(z - canyonCenter(x, Math.round(z / canyonSpacing))) < 230 + radius) continue;
      let rough = 0;
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        rough = Math.max(rough, Math.abs(heightAt(x + Math.cos(a) * radius, z + Math.sin(a) * radius) - heightAt(x, z)) / radius);
      }
      if (rough < best) {
        best = rough;
        field = { x, z, radius, seed };
      }
    }
    fields.set(key, field);
    return field;
  };

  const fieldAt = (x: number, z: number) => fieldIn(Math.floor(x / BOX_SPACING), Math.floor(z / BOX_SPACING));

  const tile = 168;
  const cells = [createCell([0, 0.45, 0.7, 0.8, 0.9, 1], 3), createCell([0, 0.7, 0.85, 1], 2), createCell([0, 0.73, 1], 1)];
  const scatter = new Scatter(cells, 8, {
    tile, range: BOX_RANGE, detail: [168, 504], capacity: 6500, bulk: BOX_PITCH, salt: 31, // 最も広い一帯4つぶんの数
    fill(x0, z0, _rand, put) {
      // 一帯は区画の境から離れているので、タイルの四隅が入る区画だけを調べれば足りる
      const near = new Set([fieldAt(x0, z0), fieldAt(x0 + tile, z0), fieldAt(x0, z0 + tile), fieldAt(x0 + tile, z0 + tile)]);
      for (const f of near) {
        if (!f) continue;
        const row = BOX_PITCH * 0.8660254;
        for (let v = Math.ceil((z0 - f.z) / row); f.z + v * row < z0 + tile; v++) {
          const shift = v % 2 ? 0.5 : 0;
          for (let u = Math.ceil((x0 - f.x) / BOX_PITCH - shift); f.x + (u + shift) * BOX_PITCH < x0 + tile; u++) {
            const x = (u + shift) * BOX_PITCH;
            const z = v * row;
            if (Math.hypot(x, z) < f.radius * 1.12) put(f.x + x - x0, f.z + z - z0, u, v, x, z, f.radius, f.seed);
          }
        }
      }
    },
  });
  const meshes = createCover(scatter, mars, /* glsl */ `
      attribute vec4 place;  // 区画の中心 x, z と、網目の中での番号
      attribute vec4 detail; // 一帯の中心から見た区画の位置, 一帯の半径, 乱数
      varying vec3 vCell;       // x=中心0..縁1, y=尾根の高さ, z=一帯の縁で0になる濃さ
      flat varying vec3 vEdge;  // 中心から辺へ向かう向きと、辺までの距離
      float hash(vec2 id, float salt) {
        return fract(sin(dot(id, vec2(127.1, 311.7)) + salt * 74.7 + detail.w * 91.0) * 43758.5453);
      }
      // 隣の区画と共有する角の番号。同じ角は、どの区画から見ても同じ番号になる
      vec2 cornerId(int k) {
        const vec2 around[6] = vec2[6](vec2(1, 1), vec2(0, 2), vec2(-1, 1), vec2(-1, -1), vec2(0, -2), vec2(1, -1));
        return vec2(2.0 * place.z + mod(place.w, 2.0), 3.0 * place.w) + around[k % 6];
      }
      // 角の位置(区画の中心から)。番号から決めたずれを足し、網目を不ぞろいにする
      vec2 corner(vec2 id) {
        vec2 jitter = vec2(hash(id, 1.0), hash(id, 2.0)) - 0.5;
        return (id * vec2(0.5, 0.288675) + jitter * 0.56) * ${BOX_PITCH.toFixed(1)} - detail.xy;
      }
      void main() {
        if (offscreen(uOrigin + place.xy, ${BOX_PITCH.toFixed(1)})) {
          gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
          return;
        }
        int side = int(position.z);
        vec2 idA = cornerId(side);
        vec2 idB = cornerId(side + 1);
        vec2 a = corner(idA);
        vec2 b = corner(idB);
        vec2 middle = vec2(0.0);
        for (int i = 0; i < 6; i++) middle += corner(cornerId(i)) / 6.0;
        vec2 inner = mix(middle, mix(a, b, position.x), position.y);
        vec2 outward = normalize(vec2(b.y - a.y, a.x - b.x));
        vEdge = vec3(outward, max(dot(a - middle, outward), 1.0));

        // 尾根の高さは角ごとに違い、所々で崩れて途切れる
        float worn = smoothstep(0.45, 0.95, hash(idA + idB, 3.0));
        float crest = mix(0.4 + 0.9 * hash(idA, 4.0), 0.4 + 0.9 * hash(idB, 4.0), position.x) * (1.0 - 3.4 * position.x * (1.0 - position.x) * worn);

        vec2 fromField = detail.xy + inner;
        float wobble = 1.0 + 0.16 * sin(atan(fromField.y, fromField.x) * 3.0 + detail.w * 6.0);
        vec2 p = uOrigin + place.xy + inner;
        float mask = (1.0 - smoothstep(0.55, 1.0, length(fromField) / (detail.z * wobble))) * (1.0 - smoothstep(0.8, 1.0, length(p) / ${BOX_RANGE.toFixed(1)}));
        vCell = vec3(position.y, crest * mask, mask);
        cover(p, ridge(position.y) * crest * mask + 0.05);
      }
    `, /* glsl */ `
      varying vec3 vCell;
      flat varying vec3 vEdge;
      void main() {
        vec2 at = vRel.xz + cameraPosition.xz;
        float fine = 1.0 - smoothstep(0.25, 1.1, max(length(dFdx(vRel)), length(dFdy(vRel))));
        float lumps = 1.7 * noises(at * 0.14).r; // 尾根の幅と崩れ方のむら
        vec3 rough = fine > 0.0 ? 1.7 * fine * noises(at * 0.85).rgb : vec3(0.0);
        float grain = rough.r;
        float x = clamp(vCell.x + 0.05 * lumps + 0.018 * grain, 0.0, 1.0);
        // 丸みのある尾根の断面。頂点の粗さが見えないよう、傾きは画素ごとに求める
        float steep = (ridge(x + 0.01) - ridge(x - 0.01)) / 0.02 * vCell.y / vEdge.z;
        float rock = smoothstep(0.12, 0.6, ridge(x) * min(vCell.y * 1.6, 1.0));
        vec3 sand = mix(vec3(0.37, 0.215, 0.145), vec3(0.47, 0.28, 0.185), 0.5 + 0.5 * lumps);
        vec3 bedrock = mix(vec3(0.60, 0.37, 0.24), vec3(0.79, 0.54, 0.37), 0.5 + 0.32 * lumps + 0.3 * grain);
        // 尾根の中央には、割れ目だった所が暗い筋になって残る
        bedrock *= 1.0 - 0.3 * smoothstep(0.975, 0.998, x + 0.014 * grain) * fine;
        paint(mix(sand, bedrock, rock), vEdge.xy * steep + 0.16 * rough.gb * (0.25 + rock), smoothstep(0.0, 0.45, vCell.z) * mix(0.82, 1.0, rock));
      }
    `, /* glsl */ `
      // 尾根の断面。x は区画の中心0..尾根の中央1
      float ridge(float x) {
        float t = clamp((x - 0.70) / 0.30, 0.0, 1.0);
        return t * t * (3.0 - 2.0 * t);
      }
    `);
  return {
    meshes,
    scatter,
    fieldAt,
    // その場所が網目の一帯の中なら1、外なら0
    at(x, z) {
      const f = fieldAt(x, z);
      return f ? 1 - sstep(0.7, 1, Math.hypot(x - f.x, z - f.z) / f.radius) : 0;
    },
  };
}

export interface MarsObjects {
  group: THREE.Group;
  follow(position: THREE.Vector3, view: ViewWedge, lite: boolean): void;
  riseAt(x: number, z: number): number; // 機体より高い岩の上を越えるために、地面をどれだけ持ち上げて扱うか
  boxwork: { x: number; z: number };    // 降り立つ所に近い、網目状の尾根の一帯の中心
  roar(): number;                       // 塵旋風の風の音の強さ(0..1)
  dip(): number;                        // 塵旋風のために下がっている気圧(hPa)
}

export function createMarsObjects(mars: MarsGround): MarsObjects {
  const group = new THREE.Group();
  const boxwork = createBoxwork(mars);
  const ripples = createRipples(mars, boxwork.at);
  const layers = createMarsRocks(mars, boxwork.at, ripples.sandIn);
  const rocks = gatherRocks(layers, 2);
  const devils = createDustDevils(mars);
  group.add(...ripples.meshes, ...boxwork.meshes, rocks.group, devils.group);
  return {
    group,
    follow(position, view, lite) {
      for (const { scatter } of [ripples, boxwork]) scatter.follow(position.x, position.z, view);
      rocks.follow(position, view, lite);
      devils.follow(position);
    },
    riseAt: createObstacles(layers[layers.length - 1].scatter),
    boxwork: boxwork.fieldAt(0, 0)!,
    roar: devils.roar,
    dip: devils.dip,
  };
}
