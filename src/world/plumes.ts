import * as THREE from 'three';
import { seededRandom } from './heightfield';
import { BAKED_NOISE_GLSL } from './noise';
import { SEA_GLSL } from './seawater';

// 立ちのぼる煙や湯気。ふくらみながら昇る、丸い塊の列として描く(熱水噴出孔と火山島の火口で共用)

export interface PlumeSource {
  x: number; y: number; z: number; // 噴き出し口
  size: number;                    // 大きさの倍率
}

export interface PlumeStyle {
  puffs: number;            // 噴き出し口1つあたりの塊の数
  rise: number;             // 昇りきる高さ(m)
  seconds: number;          // 昇りきるまでの時間
  start: number;            // 噴き出し口での半径(m)
  spread: number;           // 1m昇るごとに、半径が増える長さ
  drift: [number, number];  // 1m昇るごとに、風や潮に流される長さ(x, z)
  albedo: [number, number, number];
  opacity: number;
  haze: number;             // 中まで光が回って、陰が薄まる割合
  sight: number;            // これより遠くでは消す。地形が繰り返すので、周期の半分より短くする
}

const glsl = (v: number[]) => `vec${v.length}(${v.map((n) => n.toFixed(4)).join(', ')})`;

export function createPlumes(sources: PlumeSource[], style: PlumeStyle, uniforms: Record<string, THREE.IUniform>): THREE.Mesh {
  const rand = seededRandom(11);
  const place: number[] = [];
  const puff: number[] = [];
  for (const { x, y, z, size } of sources) {
    const lag = rand();
    for (let i = 0; i < style.puffs; i++) {
      place.push(x, y, z, size);
      puff.push((i + lag) / style.puffs, rand());
    }
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('place', new THREE.InstancedBufferAttribute(new Float32Array(place), 4));
  geometry.setAttribute('puff', new THREE.InstancedBufferAttribute(new Float32Array(puff), 2));
  geometry.instanceCount = puff.length / 2;

  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 place;
      attribute vec2 puff;
      uniform float uTime;
      varying vec3 vRel;
      varying vec2 vUv;
      varying vec3 vPuff; // 昇り具合 0..1, 乱数, 近すぎる塊と遠すぎる塊を消す濃さ
      void main() {
        float age = fract(puff.x + uTime / ${style.seconds.toFixed(1)});
        // 勢いよく噴き出し、まわりを巻き込みながら遅くなる
        float h = ${style.rise.toFixed(1)} * place.w * (1.0 - pow(1.0 - age, 1.6));
        float radius = place.w * ${style.start.toFixed(2)} + ${style.spread.toFixed(3)} * h;
        float turn = puff.y * 6.2832 + age * 2.0;
        vec3 p = place.xyz + vec3(${style.drift[0].toFixed(3)} * h, h, ${style.drift[1].toFixed(3)} * h);
        p.xz += 0.4 * radius * vec2(sin(turn * 3.0), cos(turn * 2.3));
        vRel = (modelMatrix * vec4(p, 1.0)).xyz - cameraPosition;
        vec3 v = mat3(viewMatrix) * vRel;
        vUv = position.xy;
        float d = length(v);
        vPuff = vec3(age, puff.y, smoothstep(0.4, 1.6, d / radius) * (1.0 - smoothstep(0.75, 1.0, d / ${style.sight.toFixed(1)})));
        v.xy += mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xy * radius * 1.35;
        gl_Position = vPuff.z > 0.0 ? projectionMatrix * vec4(v, 1.0) : vec4(0.0, 0.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vRel;
      varying vec2 vUv;
      varying vec3 vPuff;
      ${SEA_GLSL}
      ${BAKED_NOISE_GLSL}
      void main() {
        float r2 = dot(vUv, vUv);
        if (r2 >= 1.0) discard;
        vec4 n = noises(vUv * 1.3 + vPuff.y * 40.0 + vPuff.x * 0.6);
        float body = 1.0 - r2 + 1.1 * n.x + 0.5 * n.y - 0.25;
        float fade = smoothstep(0.0, 0.04, vPuff.x) * (1.0 - vPuff.x) * vPuff.z;
        float alpha = ${style.opacity.toFixed(3)} * smoothstep(0.0, 0.75, body) * smoothstep(1.0, 0.65, r2) * fade;
        if (alpha < 0.004) discard;
        // 手前にふくらんだ球とみなして陰をつける
        vec3 N = vec3(vUv + 0.7 * n.zw, 0.0);
        N.z = sqrt(max(1.0 - dot(N.xy, N.xy), 0.05));
        N = normalize(mix(normalize(N * mat3(viewMatrix)), SUN, ${style.haze.toFixed(2)}));
        gl_FragColor = vec4(seen(${glsl(style.albedo)} * (1.0 + 0.5 * n.y), N, vRel, 1.0), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
  }));
  mesh.frustumCulled = false; // 頂点はシェーダで動かす
  return mesh;
}
