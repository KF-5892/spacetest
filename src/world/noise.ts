import * as THREE from 'three';
import { periodicNoise, seededRandom } from './heightfield';

// GLSL simplex noise (Ashima Arts / Stefan Gustavson, MIT) + fbm。
// 各プロシージャルシェーダの先頭に連結して使う。
export const NOISE_GLSL = /* glsl */ `
vec3 mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x){ return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v){
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
        i.z + vec4(0.0, i1.z, i2.z, 1.0))
      + i.y + vec4(0.0, i1.y, i2.y, 1.0))
      + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float fbm(vec3 p){
  float f = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    f += a * snoise(p);
    p = p * 2.02 + vec3(11.7, 5.3, 7.1);
    a *= 0.5;
  }
  return f;
}
`;

// 上の式は1画素に何度も呼ぶと重い。自由に飛ぶ地表では、端と端がつながる1枚の画像に焼いたものを使う。
// 成分ごとに別の乱数で、大きさと細かさは fbm() を3段で打ち切ったものとほぼ同じ
const BAKED_SIZE = 512;
const BAKED_UNITS = 32; // 画像1枚に入る、いちばん大きな模様の数
const BAKED_RANGE = 0.7; // 値の範囲(±)

let baked: THREE.DataTexture | null = null;

export function bakedNoise(): THREE.DataTexture {
  if (baked) return baked;
  const n = BAKED_SIZE;
  const rand = seededRandom(31);
  const layer = new Float32Array(n * n);
  const texels = new Uint8Array(n * n * 4);
  for (let c = 0; c < 4; c++) {
    const sum = new Float32Array(n * n);
    for (let octave = 0; octave < 3; octave++) {
      periodicNoise(n, 3.5 * BAKED_UNITS * 2 ** octave, rand, layer);
      const amount = 0.28 * 0.5 ** octave;
      for (let k = 0; k < sum.length; k++) sum[k] += amount * layer[k];
    }
    for (let k = 0; k < sum.length; k++) texels[k * 4 + c] = Math.min(255, Math.max(0, (sum[k] / BAKED_RANGE) * 127.5 + 128));
  }
  baked = new THREE.DataTexture(texels, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  baked.wrapS = baked.wrapT = THREE.RepeatWrapping;
  baked.magFilter = THREE.LinearFilter;
  baked.minFilter = THREE.LinearMipmapLinearFilter;
  baked.generateMipmaps = true;
  baked.needsUpdate = true;
  return baked;
}

export const BAKED_NOISE_GLSL = /* glsl */ `
uniform sampler2D uNoise;
// p の1単位が、いちばん大きな模様1つぶん
vec4 noises(vec2 p) { return (texture2D(uNoise, p / ${BAKED_UNITS.toFixed(1)}) * 2.0 - 1.0) * ${BAKED_RANGE.toFixed(1)}; }
`;
