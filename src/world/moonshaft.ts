import * as THREE from 'three';
import { seededRandom } from './heightfield';
import type { MoonGround } from './moonobjects';
import { PIT, pitRadius, PIT_RADIUS_GLSL } from './moonpit';
import { NOISE_GLSL } from './noise';
import { createRocks } from './rocks';

// ============================================================
// 月の縦孔の本体。地形の高さデータでは表せない、垂直な壁・せり出した天井・横穴の口を持つ
//  - 地面より先に描き、口をふさぐ見えない「ふた」で地面が上から塗られるのを防ぐ。地面に穴を開ける必要がない
//  - 日が差すのは壁の上のほうだけなので、日なたの範囲は形から直接求める
// ============================================================

const SEGMENTS = 120;
const SHAFT_ORDER = -4;
const FLOOR_ROCK_ORDER = -3;
const LID_ORDER = -2;
const VISIBLE = 3000;
const CAVE = Math.atan2(-1, -0.4); // 横穴の向き。日の当たる壁の真下で、上からも見つけやすい

function sstep(edge0: number, edge1: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// 縁を高さ0とする壁の断面。上から下へ、深さ・外への広がり・地層の明るさを並べる
function createProfile(): { y: number; out: number; tone: number }[] {
  const rand = seededRandom(105);
  const profile = [{ y: 0, out: 0, tone: 0.33 }];
  // 壁には、厚さ1〜13mの溶岩の層が重なって見える
  for (let y = 0; y > -64;) {
    const thick = Math.min(1 + 12 * rand() ** 1.7, 64 + y);
    const recess = y > -24 && y - thick < -18; // 地表から約40mの深さに、壁を一周するくぼみがある
    const out = recess ? 4.5 : 1.7 * rand();
    const tone = 0.21 + 0.13 * rand();
    for (const k of [0, 0.5, 1]) profile.push({ y: y - thick * k, out: out + 0.3 * k, tone });
    y -= Math.max(thick, 0.5);
  }
  for (const y of [-68, -72, -76, -79, -82, -84, -86, -88, -90, -92.5, -95.5, -99, -102, -PIT.depth]) profile.push({ y, out: 1.5, tone: 0.24 });
  return profile;
}

// 深い所では、天井がせり出して壁が奥へ引っ込む(南側だけは浅い)。その一角が横穴へ続く
function undercut(angle: number, y: number): number {
  const wide = 13 * (1 - 0.8 * sstep(0.35, 0.95, Math.sin(angle)));
  // 横穴の口は、底から高さ約20m・幅約45mの弧
  const turn = Math.atan2(Math.sin(angle - CAVE), Math.cos(angle - CAVE)) + 0.03 * Math.sin(y * 0.6);
  const arch = (turn / 0.4) ** 2 + ((y + PIT.depth) / 22) ** 2;
  return wide * sstep(-62, -78, y) + 46 * (1 - sstep(0.7, 1.05, arch));
}

function createWall(): THREE.BufferGeometry {
  const rand = seededRandom(47);
  const profile = createProfile();
  const position: number[] = [];
  const edge: number[] = [];
  const tone: number[] = [];
  const rows = profile.length + 9;
  for (let row = 0; row < rows; row++) {
    for (let i = 0; i <= SEGMENTS; i++) {
      const a = ((i % SEGMENTS) / SEGMENTS) * Math.PI * 2;
      const rim = pitRadius(a);
      let r: number;
      let y: number;
      if (row < profile.length) {
        const p = profile[row];
        const rough = row === 0 ? 0 : 0.9 * Math.sin(a * 13 + p.y * 0.4) + 0.6 * Math.sin(a * 29 - p.y * 0.9) + (rand() - 0.5) * 0.9;
        r = rim + p.out + undercut(a, p.y) + rough;
        y = p.y;
        tone.push(p.tone);
      } else {
        // 底。壁ぎわには崩れた岩くずがたまる
        const k = 1 - (row - profile.length + 1) / 9;
        r = (rim + 1.8 + undercut(a, -PIT.depth)) * k;
        y = -PIT.depth + 3.2 * sstep(0.72, 1, k) * (1 - sstep(rim + 16, rim + 26, r));
        tone.push(0.31);
      }
      position.push(Math.cos(a) * r, y, Math.sin(a) * r);
      edge.push(Math.cos(a) * rim, Math.sin(a) * rim);
    }
  }
  // 継ぎ目の列は、最初の列と同じ位置にそろえる
  for (let row = 0; row < rows; row++) {
    const first = row * (SEGMENTS + 1) * 3;
    for (let k = 0; k < 3; k++) position[first + SEGMENTS * 3 + k] = position[first + k];
  }
  const index: number[] = [];
  for (let row = 0; row + 1 < rows; row++) {
    for (let i = 0; i < SEGMENTS; i++) {
      const p = row * (SEGMENTS + 1) + i;
      const q = p + SEGMENTS + 1;
      index.push(p, q, p + 1, p + 1, q, q + 1); // 穴の内側を表にする
    }
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  shape.setAttribute('edge', new THREE.Float32BufferAttribute(edge, 2));
  shape.setAttribute('tone', new THREE.Float32BufferAttribute(tone, 1));
  shape.setIndex(index);
  shape.computeVertexNormals();
  // 継ぎ目の両側で面の向きをそろえる
  const normal = shape.getAttribute('normal');
  for (let row = 0; row < rows; row++) {
    const a = row * (SEGMENTS + 1);
    const b = a + SEGMENTS;
    const [x, y, z] = [normal.getX(a) + normal.getX(b), normal.getY(a) + normal.getY(b), normal.getZ(a) + normal.getZ(b)];
    const l = Math.hypot(x, y, z) || 1;
    for (const k of [a, b]) normal.setXYZ(k, x / l, y / l, z / l);
  }
  return shape;
}

function createLid(): THREE.BufferGeometry {
  const rings = 6;
  const position = [0, 0, 0];
  const index: number[] = [];
  for (let ring = 1; ring <= rings; ring++) {
    for (let i = 0; i < SEGMENTS; i++) {
      const a = (i / SEGMENTS) * Math.PI * 2;
      const r = (pitRadius(a) * ring) / rings;
      position.push(Math.cos(a) * r, 0, Math.sin(a) * r);
      const next = (i + 1) % SEGMENTS;
      const p = 1 + (ring - 1) * SEGMENTS;
      if (ring === 1) index.push(0, p + next, p + i);
      else index.push(p - SEGMENTS + i, p - SEGMENTS + next, p + i, p - SEGMENTS + next, p + next, p + i);
    }
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  shape.setIndex(index);
  return shape;
}

// 縦孔の中の明るさ。at は穴の縁の高さを0とした、穴の中心からの位置
const PIT_LIGHT_GLSL = /* glsl */ `
uniform vec3 uPit; // 穴の中心のカメラから見た水平位置と、縁の高さ
${PIT_RADIUS_GLSL}
vec3 pitLight(vec3 at, vec3 N, vec3 V) {
  // 日の方へたどり、垂直な穴の縁と、すり鉢の縁の両方をくぐり抜ければ日が当たる
  vec2 run = uSun.xz / uSun.y;
  vec2 rim = at.xz - run * min(at.y, 0.0);
  vec2 top = at.xz + run * (${PIT.lip.toFixed(1)} - at.y);
  float sun = smoothstep(-0.7, 0.7, min(pitRadius(atan(rim.y, rim.x)) - length(rim), ${PIT.funnel.toFixed(1)} - length(top)));
  // 日の当たった壁からの照り返しが、壁や底で何度も跳ね返って中を照らす。飛びながら形が読み取れるよう、実際より明るくしてある
  vec3 wall = vec3(0.0, -10.0, -${PIT.radius.toFixed(1)}) - at;
  float reach = dot(wall, wall);
  float glow = 0.8 * max(dot(N, wall) / sqrt(reach), 0.0) / (1.0 + reach / 12000.0) + 0.3 * (0.75 + 0.25 * N.y);
  // 奥へ引っ込んだ所ほど、光は届かない
  float open = mix(0.75, 1.0, smoothstep(-80.0, 0.0, at.y)) * exp(-max(length(at.xz) - ${(PIT.radius + 6).toFixed(1)}, 0.0) / 12.0);
  return (moonLight(N, V, 1.0) - moonLight(N, V, 0.0)) * sun + glow * vec3(0.97, 0.98, 1.0) * open;
}
`;

export function createShaft(moon: MoonGround): { group: THREE.Group; follow(x: number, z: number, rim: number, eye: number): void } {
  const group = new THREE.Group();
  const uniforms = { ...moon.uniforms, uPit: { value: new THREE.Vector3() } };

  const wall = new THREE.Mesh(createWall(), new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec2 edge;
      attribute float tone;
      uniform vec3 uPit;
      varying vec3 vRel;
      varying vec3 vAt;
      varying vec3 vNormalW;
      varying float vTone;
      ${moon.ground}
      void main() {
        vNormalW = normal;
        vec2 p = uPit.xy + position.xz;
        // 上端は、描かれている地面にぴったり合わせる
        float rim = mix(uPit.z - dot(p, p) * uBend, drawnGround(uPit.xy + edge).x, smoothstep(-30.0, 0.0, position.y));
        vAt = position;
        vTone = tone;
        vRel = vec3(p.x, rim + position.y - cameraPosition.y, p.y);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vRel;
      varying vec3 vAt;
      varying vec3 vNormalW;
      varying float vTone;
      ${moon.light}
      ${NOISE_GLSL}
      ${PIT_LIGHT_GLSL}
      void main() {
        vec3 V = normalize(-vRel);
        vec3 N = normalize(vNormalW);
        float steep = 1.0 - smoothstep(0.4, 0.8, abs(N.y)); // 1=壁, 0=底と天井
        float pixel = length(fwidth(vRel));
        // 壁には縦の割れ目が走り、溶岩の層ごとに張り出し方が違う
        vec3 joint = vAt * vec3(0.30, 0.05, 0.30);
        vec3 layer = vAt * vec3(0.05, 0.75, 0.05);
        vec3 rough = vec3(snoise(joint), snoise(layer), snoise(joint + 19.0)) * mix(0.14, 0.55, steep);
        float mid = 1.0 - smoothstep(0.4, 2.0, pixel);
        if (mid > 0.0) {
          vec3 q = vAt * vec3(0.55, 0.42, 0.55);
          rough += mid * 0.42 * vec3(snoise(q), snoise(q + 31.0), snoise(q + 67.0));
        }
        float fine = 1.0 - smoothstep(0.08, 0.5, pixel);
        if (fine > 0.0) {
          vec3 q = vAt * vec3(1.9, 1.5, 1.9);
          rough += fine * 0.30 * vec3(snoise(q), snoise(q + 31.0), snoise(q + 67.0));
        }
        N = normalize(N + rough);
        float crack = smoothstep(0.5, 0.85, snoise(vAt * vec3(0.36, 0.035, 0.36) + 7.0)) * steep;
        // 層の境は、溶岩が冷え固まったあとに積もった砂の、薄く明るい筋になる
        float seam = smoothstep(0.55, 0.9, snoise(vAt * vec3(0.02, 0.5, 0.02) + 3.0)) * steep;
        float albedo = vTone * (1.0 + 0.14 * snoise(vAt * 0.11)) * (1.0 - 0.28 * crack) + 0.07 * seam;
        gl_FragColor = vec4(albedo * pitLight(vAt, N, V), 1.0);
      }
    `,
  }));
  wall.renderOrder = SHAFT_ORDER;

  const lid = new THREE.Mesh(createLid(), new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      uniform vec3 uPit;
      ${moon.ground}
      void main() {
        vec2 p = uPit.xy + position.xz;
        vec3 rel = vec3(p.x, drawnGround(p).x - cameraPosition.y, p.y);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * rel * (1.0 - min(0.02, 2.0 / length(rel) + 0.002)), 1.0);
      }
    `,
    fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
    colorWrite: false,
  }));
  lid.renderOrder = LID_ORDER;

  // 日の差し込む部分の底は、落ちてきた岩で覆われている
  const rand = seededRandom(9);
  const fallen: number[] = [];
  for (let i = 0; i < 420; i++) {
    const a = rand() * Math.PI * 2;
    const r = (PIT.radius + 6) * Math.sqrt(rand()) * (0.75 + 0.25 * rand());
    fallen.push(Math.cos(a) * r, Math.sin(a) * r, 0.7 / (1 - rand() * 0.985) ** (1 / 2.1), rand());
  }
  const span = 256;
  const { size } = moon.field;
  const [px, pz] = [((PIT.x % size) + size) % size, ((PIT.z % size) + size) % size];
  const rocks = createRocks({
    uniforms,
    toSun: moon.toSun,
    ground: /* glsl */ `
      uniform vec3 uPit;
      uniform float uBend;
      vec3 drawnGround(vec2 p) { return vec3(uPit.z - dot(p, p) * uBend - ${PIT.depth.toFixed(1)}, 0.0, 0.0); }
      bool offscreen(vec2 p, float size) { return false; }
      vec2 rockSite(vec2 p) { return vec2(0.0); }
    `,
    near: 0,
    light: /* glsl */ `
      ${moon.light}
      ${PIT_LIGHT_GLSL}
      vec3 rockColor(vec3 N, float grain) {
        vec3 at = vec3(vRel.xz - uPit.xy, vRel.y + cameraPosition.y - uPit.z).xzy;
        float stone = mix(0.30, 0.50, fract(vRandom * 91.0)) * (1.0 + 0.3 * grain);
        return stone * pitLight(at, N, normalize(-vRel)) * (0.55 + 0.45 * smoothstep(-0.1, 0.5, vAbove));
      }
    `,
    // 底には日が差さないので、影(shade)は付けない
  }, {
    tile: span, range: 1200, capacity: fallen.length / 4, facets: [3], salt: 0, period: size, largest: 6,
    fill(x0, z0, _rand, put) {
      if (px < x0 || px >= x0 + span || pz < z0 || pz >= z0 + span) return;
      for (let i = 0; i < fallen.length; i += 4) put(px + fallen[i] - x0, pz + fallen[i + 1] - z0, fallen[i + 2], fallen[i + 3]);
    },
  });
  const [floorRocks] = rocks.rocks;
  floorRocks.renderOrder = FLOOR_ROCK_ORDER;

  for (const mesh of [wall, lid]) mesh.frustumCulled = false; // 頂点はシェーダで動かす
  group.add(wall, floorRocks, lid);
  return {
    group,
    follow(x, z, rim, eye) {
      group.visible = Math.hypot(x, z) < VISIBLE;
      uniforms.uPit.value.set(x, z, rim);
      // 岩の並びは縦孔のある1か所だけなので、カメラの位置は縦孔から逆算する
      if (group.visible) rocks.scatter.follow(px - x, pz - z);
      // 底の岩は、中にいるときか、手前の縁越しに底まで見下ろせる高さと近さのときだけ描く
      const away = Math.max(0, Math.hypot(x, z) - PIT.radius - 6);
      floorRocks.visible = eye < rim || away * (PIT.depth - 6) <= (eye - rim) * 2 * (PIT.radius + 6);
    },
  };
}
