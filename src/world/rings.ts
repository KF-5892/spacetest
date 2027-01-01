import * as THREE from 'three';
import { BODIES } from '../sky/bodies';

// ============================================================
// 土星・天王星・海王星の輪。長さは、惑星の赤道半径を1とする
//  - 土星: 色と明るさは、ハッブル宇宙望遠鏡の画像から100kmごとに求めた実測値(tools/planets/rings.py)。
//    日の当たる面では照り返し、裏から見るときは透けてくる光を、輪の濃さと光の角度から計算する
//  - 天王星と海王星: 実際は暗く細くてほとんど見えないので、位置だけを合わせ、見やすい明るさの線で描く
// ============================================================

const INNER = 74000; // saturn-rings.png の、内側と外側の端(km)
const OUTER = 141000;
const BANDS = [[92000, 'C環'], [117600, 'B環'], [122100, 'カッシーニの間隙'], [136800, 'A環']] as const; // 環の名前と、外側の端(km)。端は、画像で濃さが急に変わる所
const INSIDE = 74700; // C環の内側の端
const PEAK = 0.9;    // 輪のいちばん明るい所の、土星の本体の平均に対する明るさ(同じ望遠鏡で、0.65 と 0.71)

const THIN = {
  uranus: { km: [41837, 42234, 42571, 44718, 45661, 47176, 47627, 48300, 50024, 51149], main: [51149], color: '#9fb0b8' },
  neptune: { km: [41900, 53200, 57200, 62932], main: [53200, 62932], color: '#8fa9c8' },
} as const;

const VERT = /* glsl */ `
varying vec3 vAt;
void main() {
  vAt = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uTone, uVeil;
uniform vec3 uSun, uEye;
uniform vec2 uReach;
uniform float uFlat, uPlain, uBright;
varying vec3 vAt;

void main() {
  float reach = length(vAt.xz);
  float at = (reach - uReach.x) / (uReach.y - uReach.x);
  if (at <= 0.0 || at >= 1.0) discard;
  vec3 tone = pow(texture2D(uTone, vec2(at, 0.5)).rgb, vec3(2.2)) * ${(PEAK / 0.8).toFixed(3)};
  float depth = -log(max(1.0 - texture2D(uVeil, vec2(at, 0.5)).r, 0.004)); // 光学的厚さ
  vec3 view = normalize(uEye - vAt);
  float m = max(abs(view.y), 0.02);
  float m0 = max(abs(uSun.y), 0.02);
  // 輪の粒で1回だけ跳ね返った光の割合。実測したとき(どちらの角度も25.8度)を1とする
  float back = m0 / (m + m0) * (1.0 - exp(-depth * (1.0 / m + 1.0 / m0)));
  float through = abs(m - m0) < 0.01 ? depth / m * exp(-depth / m) : m0 / (m - m0) * (exp(-depth / m) - exp(-depth / m0));
  float same = 0.5 * (1.0 - exp(-4.6 * max(depth, 0.004)));
  float light = (view.y * uSun.y > 0.0 ? back : through) / same;
  // 本体の影
  vec3 o = vec3(vAt.x, vAt.y / uFlat, vAt.z);
  vec3 d = vec3(uSun.x, uSun.y / uFlat, uSun.z);
  float b = dot(o, d);
  float gap = b * b - dot(d, d) * (dot(o, o) - 1.0);
  if (b < 0.0) light *= 1.0 - smoothstep(-0.01, 0.03, gap);
  light = mix(light, 1.0, uPlain);
  vec3 color = pow(1.0 - exp(-uBright * tone * light), vec3(1.0 / 2.2));
  gl_FragColor = vec4(color, 1.0 - exp(-depth / m));
}
`;

export interface Rings {
  readonly group: THREE.Group;
  readonly tone: THREE.Texture | null; // 輪の色と、光をさえぎる割合。本体に落ちる輪の影と、雲の上から見上げる輪に使う
  readonly veil: THREE.Texture | null;
  readonly reach: THREE.Vector2;       // 画像の内側と外側の端
  update(sun: THREE.Vector3, eye: THREE.Vector3, plain: number): void;
  close(): void;
}

function strip(): THREE.Texture {
  const texture = new THREE.Texture();
  texture.flipY = false;
  return texture;
}

// 土星の中心から km の所の、環の名前。環がなければ null
export function bandAt(km: number): string | null {
  return km < INSIDE ? null : BANDS.find(([end]) => km < end)?.[1] ?? null;
}

// bright は、本体の明るさの倍率
export function createRings(kind: 'saturn' | 'uranus' | 'neptune', bright: number): Rings {
  const group = new THREE.Group();
  const { equator, polar } = BODIES[kind];
  const reach = new THREE.Vector2(INNER / equator, OUTER / equator);
  if (kind !== 'saturn') {
    const { km, main, color } = THIN[kind];
    const shapes: THREE.BufferGeometry[] = [];
    const mats = [0.55, 0.22].map((opacity) => new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    for (const r of km) {
      const points = Array.from({ length: 256 }, (_, i) => new THREE.Vector3(Math.cos((i * Math.PI) / 128), 0, Math.sin((i * Math.PI) / 128)).multiplyScalar(r / equator));
      const shape = new THREE.BufferGeometry().setFromPoints(points);
      shapes.push(shape);
      group.add(new THREE.LineLoop(shape, mats[(main as readonly number[]).includes(r) ? 0 : 1]));
    }
    return { group, tone: null, veil: null, reach, update() {}, close() { for (const thing of [...shapes, ...mats]) thing.dispose(); } };
  }

  const [tone, veil] = [strip(), strip()];
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTone: { value: tone }, uVeil: { value: veil }, uReach: { value: reach }, uFlat: { value: polar / equator }, uPlain: { value: 0 }, uBright: { value: bright },
      uSun: { value: new THREE.Vector3(1, 0, 0) }, uEye: { value: new THREE.Vector3() },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    // 色には、すき間の分がもう入っている
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const shape = new THREE.RingGeometry(reach.x, reach.y, 256, 1).rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(shape, material);
  mesh.visible = false;
  mesh.renderOrder = 1;
  group.add(mesh);
  fetch(`${import.meta.env.BASE_URL}planets/saturn-rings.png`)
    .then((reply) => (reply.ok ? reply.blob() : Promise.reject(new Error(`saturn-rings: ${reply.status}`))))
    .then(async (data) => {
      // 上の行が色、下の行が光をさえぎる割合
      const parts = await Promise.all([0, 1].map((row) => createImageBitmap(data, 0, row, 670, 1, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })));
      [tone, veil].forEach((texture, i) => {
        texture.image = parts[i];
        texture.needsUpdate = true;
      });
      mesh.visible = true;
    })
    .catch((error) => console.warn('輪の画像を読み込めませんでした', error));
  return {
    group,
    tone,
    veil,
    reach,
    update(sun, eye, plain) {
      const u = material.uniforms;
      u.uSun.value.copy(sun);
      u.uEye.value.copy(eye);
      u.uPlain.value = plain;
    },
    close() {
      for (const thing of [tone, veil, shape, material]) thing.dispose();
    },
  };
}
