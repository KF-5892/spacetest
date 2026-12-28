import * as THREE from 'three';
import { Heightfield } from './heightfield';
import { buildMoonTerrain, MOON_SLOPE_RANGE, MOON_SUN_ELEVATION } from './moonscape';
import type { MoonTerrain } from './moonscape';
import { createMoonObjects } from './moonobjects';
import type { MoonObjects } from './moonobjects';
import { createNestedGrid, drawnGroundGlsl, MORPH_GLSL } from './nestedgrid';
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

// 地面の格子の読み方。地面のメッシュと、その上に置く物で共有する
const GRID_GLSL = /* glsl */ `
uniform sampler2D uHeight;
uniform float uSize;
uniform float uBend;
int level;
float gridSpacing() { return uSize / float(textureSize(uHeight, 0).x) * float(1 << level); }
// 格子の2倍きざみでカメラに追従させ、頂点が地形の同じ場所に乗り続けるようにする(波打ち防止)
ivec2 gridCenter() { return ivec2(floor(cameraPosition.xz / (gridSpacing() * 2.0))) * 2; }
vec2 gridOrigin() { return vec2(gridCenter()) * gridSpacing() - cameraPosition.xz; }
float gridHeight(ivec2 g) {
  int n = textureSize(uHeight, 0).x;
  return texelFetch(uHeight, ((g + gridCenter()) * (1 << level)) & (n - 1), 0).r;
}
${MORPH_GLSL}
`;

// 日の光と地球の照り返し。これも地面と物で共有し、物だけが浮いた色にならないようにする
const LIGHT_GLSL = /* glsl */ `
uniform vec3 uSun;
uniform vec3 uEarth;
// 反射率1の面の明るさ。V は視点への向き, sunlit は日の当たる割合
vec3 moonLight(vec3 N, vec3 V, float sunlit) {
  float mu0 = max(dot(N, uSun), 0.0);
  // 月の砂は平らに見える反射をするので、ランバートより明暗差を弱める
  float lit = mix(mu0, mu0 / (mu0 + max(dot(N, V), 0.0) + 0.25), 0.45) * 1.9;
  // 太陽を背にした側が明るくなる(衝効果)
  lit *= 1.0 + 0.35 * pow(max(dot(V, uSun), 0.0), 8.0);
  // 影の中は地球の照り返しで見せる。真っ黒だと地面との距離がつかめない
  vec3 earthshine = vec3(0.036, 0.042, 0.054) + max(dot(N, uEarth), 0.0) * vec3(0.24, 0.30, 0.42);
  return lit * sunlit * vec3(1.0, 0.98, 0.94) + earthshine;
}
`;

function createUniforms(t: MoonTerrain): Record<string, THREE.IUniform> {
  const height = new THREE.DataTexture(t.height, t.n, t.n, THREE.RedFormat, THREE.FloatType);
  height.needsUpdate = true;
  const relief = new THREE.DataTexture(t.texels, t.n, t.n, THREE.RGBAFormat, THREE.UnsignedByteType);
  relief.wrapS = relief.wrapT = THREE.RepeatWrapping;
  relief.magFilter = THREE.LinearFilter;
  relief.minFilter = THREE.LinearMipmapLinearFilter;
  relief.generateMipmaps = true;
  relief.anisotropy = 8;
  relief.needsUpdate = true;
  return {
    uHeight: { value: height },
    uRelief: { value: relief },
    uSun: { value: SUN_DIR },
    uEarth: { value: EARTH_DIR },
    uSize: { value: t.size },
    uBend: { value: 0.5 / GROUND_RADIUS },
    uSlopeRange: { value: MOON_SLOPE_RANGE },
  };
}

function createGround(uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vGround;
      varying vec3 vWorldPos;
      ${GRID_GLSL}
      void main() {
        level = int(position.y);
        float cell = gridSpacing();
        ivec2 g = ivec2(position.xz);
        vGround = vec2(g + gridCenter()) * cell;
        vec2 fromCamera = vGround - cameraPosition.xz;
        float h = morphedHeight(g, morphAmount(fromCamera, cell * ${HALF.toFixed(1)}));
        float d = length(fromCamera);
        h *= 1.0 - smoothstep(4800.0, 6000.0, d); // 最外周に近い山頂が地平線から切れて見えないよう低くする
        vWorldPos = vec3(vGround.x, h - d * d * uBend, vGround.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uRelief;
      uniform float uSize;
      uniform float uSlopeRange;
      varying vec2 vGround;
      varying vec3 vWorldPos;
      ${LIGHT_GLSL}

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
        gl_FragColor = vec4(albedo * moonLight(N, V, relief.b), 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(createNestedGrid(LEVELS, HALF), mat);
  mesh.frustumCulled = false; // 頂点はシェーダで動かすので、元の位置による判定は使えない
  return mesh;
}

export function createMoonSurface(shared: SharedUniforms): Surface {
  const group = new THREE.Group();
  const earth = createEarth(EARTH_APPARENT_RADIUS, { uTime: shared.uTime, uLightDir: { value: SUN_DIR } });
  group.add(earth.group);

  let field: Heightfield | null = null;
  let objects: MoonObjects | null = null;
  let loading = false;
  const receive = (t: MoonTerrain) => {
    field = new Heightfield(t.n, t.size, t.height);
    const uniforms = createUniforms(t);
    objects = createMoonObjects({
      field,
      terrain: t,
      toSun: SUN_DIR,
      uniforms,
      ground: GRID_GLSL + drawnGroundGlsl(LEVELS, HALF, 'dot(at, at) * uBend'),
      light: LIGHT_GLSL,
    });
    group.add(createGround(uniforms), objects.group);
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
      return objects ? objects.heightAt(x, z) : 0;
    },
    wrap(pos) {
      if (!field) return;
      pos.x -= field.size * Math.round(pos.x / field.size);
      pos.z -= field.size * Math.round(pos.z / field.size);
    },
    keepOffWalls(pos) {
      objects?.keepOffWalls(pos);
    },
    // 滑り込むうちに大クレーターの縁を越え、中央丘と影が開ける位置
    spawn() {
      const y = this.heightAt(60, 60) + 170;
      return { pos: new THREE.Vector3(60, y, 60), look: new THREE.Vector3(1060, y - 170, -60) };
    },
    follow(camera, _touring, lite) {
      objects?.follow(camera, lite);
      earth.group.position.copy(camera.position).addScaledVector(EARTH_DIR, EARTH_DISTANCE);
    },
  };
}
