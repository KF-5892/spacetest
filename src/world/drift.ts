import * as THREE from 'three';
import { seededRandom } from './heightfield';
import { SEA_GLSL } from './seawater';

// ============================================================
// 水の中に漂うものと、水面を抜けるときの泡・しぶき(FR-27)
//  - 粒はカメラを包む箱の中にだけあり、箱から出た粒は反対側から入り直す。どれだけ進んでも数は増えない
//  - 深い所では、沈んでいくマリンスノーが灯りに浮かび、ところどころで小さな生き物が青く光る
// ============================================================

// 箱の一辺。地形の1周期(8192m)を割り切る長さにして、座標が折り返しても粒が飛ばないようにする
const MOTE_BOX = 32;
const MOTES = 1500;
const FROTH_BOX = 8;
const FROTH = 1000;

const POINT_GLSL = /* glsl */ `
attribute float luck;
uniform vec3 uShift;
uniform float uPixels; // 画面の高さ(画素)
varying vec3 vRel;
varying float vLuck;
varying float vAlpha;
// 一辺 box の箱の中の位置を決め、直径 size の点として描く。1画素より小さい粒は、その分だけ薄くする
void mote(float box, float size) {
  vRel = (fract(position - uShift) - 0.5) * box;
  vLuck = luck;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.0);
  float d = length(vRel);
  float px = 0.5 * uPixels * projectionMatrix[1][1] * size / max(gl_Position.w, 0.1);
  vAlpha = min(1.0, px * px / 2.0) * (1.0 - smoothstep(0.34, 0.5, d / box)) * smoothstep(0.6, 1.6, d);
  gl_PointSize = clamp(px, 1.4, 48.0);
}
`;

function createCloud(count: number, seed: number): THREE.BufferGeometry {
  const rand = seededRandom(seed);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from({ length: count * 3 }, rand), 3));
  geometry.setAttribute('luck', new THREE.BufferAttribute(Float32Array.from({ length: count }, rand), 1));
  return geometry;
}

export interface Drift {
  group: THREE.Group;
  // froth は、水面を抜けた直後の泡やしぶきの多さ
  follow(camera: THREE.Vector3, under: boolean, froth: number, lite: boolean): void;
}

export function createDrift(uniforms: Record<string, THREE.IUniform>, time: THREE.IUniform<number>): Drift {
  const group = new THREE.Group();
  const pixels = { value: 1 };
  const size = new THREE.Vector2();
  const add = (geometry: THREE.BufferGeometry, shift: THREE.Vector3, extra: Record<string, THREE.IUniform>, vertexShader: string, fragmentShader: string) => {
    const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
      uniforms: { ...uniforms, ...extra, uShift: { value: shift }, uPixels: pixels },
      vertexShader: POINT_GLSL + vertexShader,
      fragmentShader: /* glsl */ `
        varying vec3 vRel;
        varying float vLuck;
        varying float vAlpha;
        ${SEA_GLSL}
        ${fragmentShader}
      `,
      transparent: true,
      depthWrite: false,
    }));
    points.frustumCulled = false; // 頂点はシェーダで動かす
    points.onBeforeRender = (renderer) => { pixels.value = renderer.getDrawingBufferSize(size).y; };
    group.add(points);
    return points;
  };

  const moteShift = new THREE.Vector3();
  const motes = add(createCloud(MOTES, 46), moteShift, {}, /* glsl */ `
    void main() { mote(${MOTE_BOX.toFixed(1)}, 0.014 + 0.030 * luck * luck); }
  `, /* glsl */ `
    uniform float uTime;
    void main() {
      vec2 q = gl_PointCoord - 0.5;
      float body = 1.0 - smoothstep(0.1, 0.5, length(q));
      float d = length(vRel);
      vec3 dir = vRel / d;
      float depth = max(-(cameraPosition.y + vRel.y), 0.0);
      vec3 light = waterGlow(dir) + 0.22 * uAdapt * exp(-FADE * depth) + 0.55 * uLamp.w * lampBeam(dir) / (1.0 + d * d / 60.0) * exp(-uClear * d);
      // 薄明るい層より下では、多くの生き物が自ら青く光る
      float spark = step(0.955, vLuck) * smoothstep(120.0, 260.0, depth) * pow(max(sin(uTime * 0.9 + vLuck * 4000.0), 0.0), 24.0);
      light = mix(light, vec3(0.05, 0.75, 1.6), spark);
      gl_FragColor = vec4(develop(light), body * vAlpha * mix(0.55, 1.0, spark));
    }
  `);

  // 水に飛び込むと泡に包まれ、飛び出すとしぶきが散る
  const frothShift = new THREE.Vector3();
  const amount = { value: 0 };
  const wet = { value: 1 };
  const froth = add(createCloud(FROTH, 9), frothShift, { uAmount: amount, uWet: wet }, /* glsl */ `
    uniform float uWet;
    void main() { mote(${FROTH_BOX.toFixed(1)}, mix(0.025, 0.045, uWet) * (0.35 + 1.9 * luck * luck * luck)); }
  `, /* glsl */ `
    uniform float uAmount;
    uniform float uWet;
    void main() {
      float r = 2.0 * length(gl_PointCoord - 0.5);
      if (r > 1.0) discard;
      // 泡は、縁が明るく中が透けて見える
      float body = mix(1.0 - 0.6 * r, 0.25 + 0.75 * smoothstep(0.35, 0.95, r) + 0.5 * smoothstep(0.3, 0.0, length(gl_PointCoord - vec2(0.36, 0.3))), uWet);
      vec3 dir = normalize(vRel);
      vec3 light = mix(vec3(0.85, 0.95, 1.05), waterGlow(dir) * 1.6 + vec3(0.18, 0.30, 0.36), uWet);
      gl_FragColor = vec4(develop(light), body * vAlpha * smoothstep(0.0, 0.3, uAmount - 0.6 * fract(vLuck * 17.0)) * 0.8);
    }
  `);

  const shiftTo = (shift: THREE.Vector3, { x, y, z }: THREE.Vector3, rise: number, box: number) => {
    const wrap = (v: number) => v / box - Math.floor(v / box);
    shift.set(wrap(x), wrap(y - rise * time.value), wrap(z));
  };
  return {
    group,
    follow(camera, under, foam, lite) {
      motes.visible = under;
      motes.geometry.setDrawRange(0, lite ? MOTES / 2 : MOTES);
      shiftTo(moteShift, camera, -0.0004, MOTE_BOX);
      froth.visible = foam > 0;
      amount.value = foam;
      wet.value = under ? 1 : 0;
      shiftTo(frothShift, camera, under ? 0.5 : -5, FROTH_BOX);
    },
  };
}
