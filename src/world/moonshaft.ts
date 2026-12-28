import * as THREE from 'three';
import { seededRandom } from './heightfield';
import type { MoonGround } from './moonobjects';
import { PIT, PIT_GLSL, pitFloor, pitRadius } from './moonpit';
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
const CAVE = { angle: Math.PI + 0.25, floor: -110 }; // 横穴の口。西の壁の奥にある

function sstep(edge0: number, edge1: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// 縁を高さ0とする壁の断面。上から下へ、深さ・外への広がり・地層の明るさを並べる。notch は深くえぐれた段
function createProfile(): { y: number; out: number; tone: number; notch: boolean }[] {
  const rand = seededRandom(105);
  const profile: { y: number; out: number; tone: number; notch: boolean }[] = [];
  // 固い溶岩の層が、高さ1〜3mの明るい帯になって4〜11mおきに張り出し、その間は少し引っ込む
  for (let y = 0; y > -116;) {
    const next = y - 4 - 7 * rand() ** 1.4;
    const band = y - 1 - 2 * rand();
    const notch = y > -30 && next < -30; // まわりの地面から約50mの深さ
    const [out, back] = [0.5 * rand(), 1.2 + 0.8 * rand()];
    const [light, dark] = [0.36 + 0.05 * rand(), 0.21 + 0.05 * rand()];
    for (const at of [y, band]) profile.push({ y: at, out, tone: light, notch: false });
    for (const at of [band - 0.3, (band + next) / 2, next + 0.3]) profile.push({ y: at, out: back, tone: dark, notch });
    y = next;
  }
  return profile;
}

// 深い所では、天井がせり出して壁が奥へ引っ込む。西側が最も深く、その一角が横穴へ続く
function undercut(angle: number, y: number): number {
  // 横穴の口は、底から高さ約20m・幅約45mの弧
  const turn = Math.atan2(Math.sin(angle - CAVE.angle), Math.cos(angle - CAVE.angle)) + 0.03 * Math.sin(y * 0.6);
  const arch = (turn / 0.32) ** 2 + ((y - CAVE.floor) / 22) ** 2;
  return (8 + 17 * west(angle)) * sstep(-60, -70, y) + 40 * (1 - sstep(0.7, 1.05, arch));
}

function west(angle: number): number {
  return Math.max(0, -Math.cos(angle));
}

// 壁の底が床に着く所までの、中心からの距離
function floorEdge(angle: number): number {
  const rim = pitRadius(angle) + 1.5;
  const reach = rim + undercut(angle, pitFloor(Math.cos(angle) * rim, Math.sin(angle) * rim));
  return rim + undercut(angle, pitFloor(Math.cos(angle) * reach, Math.sin(angle) * reach));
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
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const edgeOfFloor = floorEdge(a);
      let r = 0;
      let y = -Infinity;
      if (row < profile.length) {
        const p = profile[row];
        const rough = row === 0 ? 0 : 0.9 * Math.sin(a * 13 + p.y * 0.4) + 0.6 * Math.sin(a * 29 - p.y * 0.9) + (rand() - 0.5) * 0.9;
        y = p.y;
        r = rim + (row === 0 ? 0 : p.out) + (p.notch ? 2 + 4.5 * west(a) : 0) + undercut(a, y) + rough;
        tone.push(p.tone);
      } else {
        tone.push(0.31);
      }
      // 底と、底より下に入る壁
      if (y < pitFloor(c * r, s * r)) {
        r = edgeOfFloor * (1 - Math.max(0, row - profile.length + 1) / 9);
        y = pitFloor(c * r, s * r);
      }
      position.push(c * r, y, s * r);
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
${PIT_GLSL}
vec3 pitLight(vec3 at, vec3 N, vec3 V) {
  // 日の方へたどり、垂直な穴の縁と、すり鉢の縁の両方をくぐり抜ければ日が当たる
  vec2 run = uSun.xz / uSun.y;
  vec2 rim = at.xz - run * min(at.y, 0.0);
  vec2 top = at.xz + run * (${PIT.lip.toFixed(1)} - at.y);
  float sun = smoothstep(-0.7, 0.7, min(pitRadius(atan(rim.y, rim.x)) - length(rim), ${PIT.funnel.toFixed(1)} - length(top)));
  // 日の当たった壁からの照り返しが、壁や底で何度も跳ね返って中を照らす。飛びながら形が読み取れるよう、実際より明るくしてある
  vec3 wall = vec3(0.0, -10.0, -${PIT.radius.toFixed(1)}) - at;
  float reach = dot(wall, wall);
  float glow = 0.8 * max(dot(N, wall) / sqrt(reach), 0.0) / (1.0 + reach / 12000.0) + 0.36 * (0.75 + 0.25 * N.y);
  // 奥へ引っ込んだ所ほど、光は届かない
  float open = mix(0.75, 1.0, smoothstep(-80.0, 0.0, at.y)) * exp(-max(length(at.xz) - ${(PIT.radius + 6).toFixed(1)}, 0.0) / 16.0);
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
        float albedo = vTone * (1.0 + 0.14 * snoise(vAt * 0.11)) * (1.0 - 0.28 * crack);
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

  // 底には、落ちてきた岩が散らばる。上から砂が降ってこない、せり出した天井の下ほど多く残っている
  const rand = seededRandom(9);
  const fallen: number[] = [];
  for (let i = 0; i < 900; i++) {
    const a = rand() * Math.PI * 2;
    const r = (floorEdge(a) - 2) * Math.sqrt(rand());
    if (r < PIT.radius && rand() < 0.6) continue;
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
      ${PIT_GLSL}
      vec3 drawnGround(vec2 p) {
        vec2 at = p - uPit.xy;
        float y = pitFloor(at);
        return vec3(uPit.z - dot(p, p) * uBend + y, pitFloor(at + vec2(1.0, 0.0)) - y, pitFloor(at + vec2(0.0, 1.0)) - y);
      }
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
      floorRocks.visible = eye < rim || away * 86 <= (eye - rim) * (2 * PIT.radius + 40);
    },
  };
}
