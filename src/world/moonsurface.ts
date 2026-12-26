import * as THREE from 'three';
import { Heightfield } from './heightfield';
import { buildMoonTerrain, MOON_SLOPE_RANGE, MOON_SUN_ELEVATION } from './moonscape';
import type { MoonTerrain } from './moonscape';
import { createEarth } from './planets';
import type { SharedUniforms } from './planets';
import type { Surface } from './surface';

// ============================================================
// 月面シーン(フリーフライトの地表: FR-25)
//  - 空気がないので霞で遠景を隠せない。地形は端のない周期地形にし、地平線の丸みで果てを隠す
//  - 影は太陽を +z 側に固定して事前計算してある(moonscape.ts)
// ============================================================

const SUN_DIR = new THREE.Vector3(0, Math.sin(MOON_SUN_ELEVATION), Math.cos(MOON_SUN_ELEVATION));

// 格子の最外周(±6144)が、離脱高度からでも地平線の下に沈む丸みにする
const GROUND_RADIUS = 14000;

// 地球は、フリーフライトの宇宙で月の位置から見える大きさ(視直径 約11.6°)に合わせる
const EARTH_DIR = new THREE.Vector3(0.88, 0.2, -0.43).normalize();
const EARTH_DISTANCE = 2900;
const EARTH_APPARENT_RADIUS = 293;

const LEVELS = 5;
const HALF = 96; // 1段あたりの半径(セル数)

// カメラを中心に、外側ほど粗い格子を入れ子にする。y には格子の間隔を入れ、頂点シェーダで使う
function createNestedGrid(cell: number): THREE.BufferGeometry {
  const side = HALF * 2 + 1;
  const position = new Float32Array(LEVELS * side * side * 3);
  const index: number[] = [];
  let p = 0;
  for (let level = 0; level < LEVELS; level++) {
    const s = cell * 2 ** level;
    const first = p / 3;
    for (let j = -HALF; j <= HALF; j++) {
      for (let i = -HALF; i <= HALF; i++) {
        position[p++] = i * s;
        position[p++] = s;
        position[p++] = j * s;
      }
    }
    // 段どうしは最大1セルずれるので、穴を2セル小さくして重ね、継ぎ目に隙間を作らない
    const hole = level === 0 ? 0 : HALF / 2 - 2;
    for (let j = -HALF; j < HALF; j++) {
      for (let i = -HALF; i < HALF; i++) {
        if (i >= -hole && i < hole && j >= -hole && j < hole) continue;
        const a = first + (j + HALF) * side + (i + HALF);
        index.push(a, a + side, a + 1, a + 1, a + side, a + side + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setIndex(index);
  return geo;
}

function createGround(t: MoonTerrain): THREE.Mesh {
  const height = new THREE.DataTexture(t.height, t.n, t.n, THREE.RedFormat, THREE.FloatType);
  height.needsUpdate = true;
  const relief = new THREE.DataTexture(t.texels, t.n, t.n, THREE.RGBAFormat, THREE.UnsignedByteType);
  relief.wrapS = relief.wrapT = THREE.RepeatWrapping;
  relief.magFilter = THREE.LinearFilter;
  relief.minFilter = THREE.LinearMipmapLinearFilter;
  relief.generateMipmaps = true;
  relief.anisotropy = 8;
  relief.needsUpdate = true;

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uHeight: { value: height },
      uRelief: { value: relief },
      uSun: { value: SUN_DIR },
      uEarth: { value: EARTH_DIR },
      uSize: { value: t.size },
      uBend: { value: 0.5 / GROUND_RADIUS },
      uSlopeRange: { value: MOON_SLOPE_RANGE },
    },
    vertexShader: /* glsl */ `
      uniform sampler2D uHeight;
      uniform float uSize;
      uniform float uBend;
      varying vec2 vGround;
      varying vec3 vWorldPos;
      void main() {
        // 格子の2倍きざみでカメラに追従させ、頂点が地形の同じ場所に乗り続けるようにする(波打ち防止)
        float snap = position.y * 2.0;
        vGround = position.xz + floor(cameraPosition.xz / snap) * snap;
        float n = float(textureSize(uHeight, 0).x);
        float h = texelFetch(uHeight, ivec2(mod(vGround / uSize * n + 0.5, n)), 0).r;
        float d = distance(vGround, cameraPosition.xz);
        h *= 1.0 - smoothstep(4800.0, 6000.0, d); // 最外周に近い山頂が地平線から切れて見えないよう低くする
        vWorldPos = vec3(vGround.x, h - d * d * uBend, vGround.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uRelief;
      uniform vec3 uSun;
      uniform vec3 uEarth;
      uniform float uSize;
      uniform float uSlopeRange;
      varying vec2 vGround;
      varying vec3 vWorldPos;

      // PCG3D (Jarzynski & Olano 2020)
      vec3 hash3(ivec2 c) {
        uvec3 v = uvec3(c, c.x ^ c.y) * 1664525u + 1013904223u;
        v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
        v ^= v >> 16u;
        v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
        return vec3(v) / 4294967295.0;
      }

      // テクスチャ(4m)より細かい小クレーター。xy=勾配, z=明るさの増減
      vec3 pits(vec2 p, float count) {
        float cell = uSize / count;
        vec2 q = p / cell;
        // 影響範囲を0.6セル以内に抑えてあるので、近い4セルだけ調べれば足りる
        vec2 id = floor(q - 0.5);
        vec3 sum = vec3(0.0);
        for (int j = 0; j <= 1; j++) {
          for (int i = 0; i <= 1; i++) {
            vec2 c = id + vec2(i, j);
            vec3 r = hash3(ivec2(mod(c, count)));
            float age = fract(r.z * 17.0); // 0=新しく鋭い, 1=崩れて浅い
            vec2 d = q - c - 0.1 - 0.8 * r.xy;
            float radius = 0.05 + 0.3 * r.z * r.z * r.z;
            float t = length(d) / radius;
            if (t >= 1.7) continue;
            float s = (1.7 - t) / 0.7;
            float sharp = t < 1.0 ? 0.62 * t : -0.26 * s * s;
            float soft = 0.34 * sin(min(t * 0.6, 1.0) * 3.14159);
            vec2 dir = d / (length(d) + 1e-4);
            sum += vec3(dir * mix(sharp, soft, smoothstep(0.0, 0.6, age)), (1.0 - age) * (t < 1.0 ? -0.03 : 0.05 * s));
          }
        }
        return sum;
      }

      void main() {
        vec4 relief = texture2D(uRelief, vGround / uSize + 0.5 / vec2(textureSize(uRelief, 0)));
        vec2 slope = (relief.rg * 2.0 - 1.0) * uSlopeRange;
        float albedo = relief.a;

        // 1画素の幅が模様の大きさに近づいたら消す(遠景のちらつき防止)
        float px = max(length(dFdx(vGround)), length(dFdy(vGround)));
        float wide = 1.0 - smoothstep(1.6, 6.0, px);
        if (wide > 0.0) {
          vec3 g = pits(vGround, 256.0) * wide;
          float fine = 1.0 - smoothstep(0.4, 1.6, px);
          if (fine > 0.0) g += pits(vGround + 3.7, 1024.0) * fine * 0.8;
          float grain = 1.0 - smoothstep(0.1, 0.4, px);
          if (grain > 0.0) g += pits(vGround - 9.1, 4096.0) * grain * 0.6;
          slope += g.xy;
          albedo += g.z;
        }

        vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
        vec3 V = normalize(cameraPosition - vWorldPos);
        float mu0 = max(dot(N, uSun), 0.0);
        // 月の砂は平らに見える反射をするので、ランバートより明暗差を弱める
        float lit = mix(mu0, mu0 / (mu0 + max(dot(N, V), 0.0) + 0.25), 0.45) * 1.9;
        // 太陽を背にした側が明るくなる(衝効果)
        lit *= 1.0 + 0.35 * pow(max(dot(V, uSun), 0.0), 8.0);
        // 影の中は地球の照り返しで見せる。真っ黒だと地面との距離がつかめない
        vec3 earthshine = vec3(0.036, 0.042, 0.054) + max(dot(N, uEarth), 0.0) * vec3(0.24, 0.30, 0.42);
        vec3 col = albedo * (lit * relief.b * vec3(1.0, 0.98, 0.94) + earthshine);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(createNestedGrid(t.size / t.n), mat);
  mesh.frustumCulled = false; // 頂点はシェーダで動かすので、元の位置による判定は使えない
  return mesh;
}

export function createMoonSurface(shared: SharedUniforms): Surface {
  const group = new THREE.Group();
  const earth = createEarth(EARTH_APPARENT_RADIUS, { uTime: shared.uTime, uLightDir: { value: SUN_DIR } });
  group.add(earth.group);

  let field: Heightfield | null = null;
  let loading = false;
  const receive = (t: MoonTerrain) => {
    field = new Heightfield(t.n, t.size, t.height);
    group.add(createGround(t));
  };

  return {
    kind: 'moon',
    label: '月面',
    group,
    sunDir: SUN_DIR,
    get ready() {
      return field !== null;
    },
    // 生成に1秒近くかかるので、飛行を止めないよう別スレッドで行う
    prepare() {
      if (loading) return;
      loading = true;
      const worker = new Worker(new URL('./moonscape.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<MoonTerrain>) => {
        worker.terminate();
        receive(e.data);
      };
      worker.onerror = () => {
        worker.terminate();
        receive(buildMoonTerrain());
      };
    },
    heightAt(x, z) {
      return field ? field.at(x, z) : 0;
    },
    confine(pos) {
      if (!field) return;
      pos.x -= field.size * Math.round(pos.x / field.size);
      pos.z -= field.size * Math.round(pos.z / field.size);
    },
    // 滑り込むうちに大クレーターの縁を越え、中央丘と影が開ける位置
    spawn() {
      const y = this.heightAt(60, 60) + 170;
      return { pos: new THREE.Vector3(60, y, 60), look: new THREE.Vector3(1060, y - 170, -60) };
    },
    follow(camera) {
      earth.group.position.copy(camera).addScaledVector(EARTH_DIR, EARTH_DISTANCE);
    },
  };
}
