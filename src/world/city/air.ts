import * as THREE from 'three';
import { BAKED_NOISE_GLSL } from '../noise';

// 街の空と光。明るさに比例する値で計算し、最後に develop() で画面の色に直す(海の seawater.ts と同じ考え方)

export const AIR_GLSL = /* glsl */ `
uniform vec3 uSun;      // 太陽の向き
uniform vec3 uSunlight; // 日の光の強さ

// 明るい所を白く飛ばさずに写す。明暗の差は、わずかに強める
vec3 develop(vec3 light) {
  vec3 c = sqrt(1.0 - exp(-1.7 * light));
  return mix(c, c * c * (3.0 - 2.0 * c), 0.42);
}

vec3 skyLight(vec3 dir) {
  float up = max(dir.y, 0.0);
  vec3 c = mix(vec3(0.60, 0.77, 1.00), vec3(0.030, 0.125, 0.43), 1.0 - exp(-3.6 * up));
  float s = max(dot(dir, uSun), 0.0);
  float s4 = s * s * s * s;
  return c + vec3(1.0, 0.90, 0.74) * (0.13 * s4 * s + 0.30 * pow(s4, 14.0));
}

// 遠くの物を、水平線ぎわの空の色に溶かす。青い光ほど早く散るので、遠い物は先に青みがかる
const vec3 CLARITY = vec3(1.0 / 78000.0, 1.0 / 60000.0, 1.0 / 38000.0);
vec3 throughAir(vec3 light, vec3 rel) {
  float d = length(rel);
  vec3 dir = rel / d;
  // 空気は低い所ほど濃い
  float low = 1.0 - 0.45 * smoothstep(0.0, 1800.0, cameraPosition.y + 0.5 * rel.y);
  vec3 clear = exp(-d * low * CLARITY);
  return mix(skyLight(vec3(dir.x, 0.02, dir.z)) * vec3(0.90, 0.94, 1.0), light, clear);
}

// 反射率 albedo の面が返す光。sun は日の当たる割合、open は空の見える割合
vec3 lit(vec3 albedo, vec3 N, float sun, float open) {
  vec3 sky = vec3(0.27, 0.345, 0.48) * (0.66 + 0.34 * N.y);
  vec3 bounce = uSunlight * vec3(0.085, 0.078, 0.066) * (1.0 - 0.6 * N.y); // 地面や向かいの壁からの照り返し
  return albedo * (uSunlight * max(dot(N, uSun), 0.0) * sun + (sky + bounce) * open);
}
`;

export function createCitySky(uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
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
      ${AIR_GLSL}
      ${BAKED_NOISE_GLSL}
      void main() {
        vec3 dir = normalize(vRel);
        vec3 light = skyLight(vec3(dir.x, max(dir.y, 0.0), dir.z));
        float s = max(dot(dir, uSun), 0.0);
        light += vec3(14.0, 13.0, 11.0) * smoothstep(0.99985, 0.99995, s);
        if (dir.y > 0.008) {
          // 高い所の、薄い巻雲
          vec2 h = dir.xz / (dir.y + 0.24) * 0.42 + uTime * vec2(0.0006, 0.0002);
          vec4 veil = noises(h * vec2(1.0, 2.6) + 0.35 * noises(h * 1.7).xy + 9.3);
          float thin = smoothstep(0.02, 0.55, veil.x + 0.35 * veil.y + 0.2 * noises(h * vec2(4.0, 9.0)).x) * smoothstep(0.03, 0.28, dir.y);
          light = mix(light, vec3(0.92, 0.95, 1.0), 0.26 * thin);
          // 底の平らな、晴れた日の積雲
          vec2 p = dir.xz / (dir.y + 0.16) * 0.80 + uTime * vec2(0.0016, -0.0004);
          vec4 big = noises(p);
          vec4 puff = noises(p * 3.1 + 0.35 * big.zw);
          vec4 wisp = noises(p * 9.0 + 0.5 * puff.xy);
          float thick = big.x + 0.55 * big.y + 0.32 * puff.x + 0.14 * puff.y + 0.09 * wisp.x - 0.30;
          float cloud = smoothstep(0.0, 0.30, thick) * smoothstep(0.01, 0.10, dir.y);
          vec4 ahead = noises(p + uSun.xz * 0.10); // 日の側に厚みがあるほど陰になる
          float shade = smoothstep(-0.15, 0.55, ahead.x + 0.5 * ahead.y + 0.25 * puff.x - 0.26);
          vec3 white = mix(vec3(1.22, 1.18, 1.10), vec3(0.54, 0.61, 0.72), shade);
          light = mix(light, mix(skyLight(vec3(dir.x, 0.02, dir.z)), white, smoothstep(0.02, 0.32, dir.y)), 0.92 * cloud);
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
