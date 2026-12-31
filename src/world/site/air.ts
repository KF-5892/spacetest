import * as THREE from 'three';

// 実際の地形に降りる場所の空気。高いほど薄くなる塵やもやが、日の光を散らす。地面と空で、同じ式を使う

export interface Air {
  thick: number; // 高さ0での、1 mあたりの濃さ
  scale: number; // 濃さが 1/2.7 になる高さ(m)
  veil: number;  // 遠くの地面にかける霞の、実際の濃さに対する割合。実際のままだと、遠くの山がほとんど見えない
  cover: number; // この空気の上にある雲の厚さ。空を見上げたときだけ加える
  sun: boolean;  // 太陽が見えるか
  // その高さ(m)での、もやの明るさ。線形で、赤・緑・青
  haze(y: number, out: THREE.Vector3): THREE.Vector3;
}

// 先に uniform float uRadius と vec3 uSun(太陽の向き) を定義しておくこと
export const AIR_GLSL = /* glsl */ `
uniform float uThick, uScale;
uniform vec3 uHaze;

// 高さ y0 と y1 の間を、長さ s だけ見通したときの、光のさえぎられ方
float airBetween(float y0, float y1, float s) {
  float a = exp(-y0 / uScale), b = exp(-y1 / uScale), t = (y1 - y0) / uScale;
  return uThick * s * (abs(t) < 0.02 ? 0.5 * (a + b) : (a - b) / t);
}

// 宇宙まで見通したときの、光のさえぎられ方。mu は向きの上下(真上が1)。天体の丸みに沿った空気の層を通る長さは、チャップマン関数の近似で求める
float airAbove(float y0, float mu) {
  float x0 = (uRadius + y0) / uScale;
  float thick = uThick * uScale * exp(-y0 / uScale);
  float c0 = sqrt(1.5707963 * x0);
  float up = thick * c0 / ((c0 - 1.0) * abs(mu) + 1.0);
  if (mu >= 0.0) return up;
  float x1 = x0 * sqrt(1.0 - mu * mu); // いちばん低い所を通るときの高さ
  return 2.0 * thick * exp(min(x0 - x1, y0 / uScale + 1.0)) * sqrt(1.5707963 * x1) - up;
}

// もやの明るさ。太陽に近い向きほど明るい
vec3 hazeToward(vec3 way) {
  float c = max(dot(way, uSun), 0.0);
  float c4 = c * c * c * c;
  return uHaze * (1.0 + 0.35 * c * c + 0.9 * c4 * c4 * c4 * c4);
}
`;

const UNIT = new THREE.SphereGeometry(1, 48, 24);

export function createAirSky(uniforms: Record<string, THREE.IUniform>, sun: boolean): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  const material = new THREE.ShaderMaterial({
    defines: sun ? { SUN: '' } : {},
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWay;
      void main() {
        vWay = position;
        gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0)).xyww; // どんな山より奥に描く
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uRadius, uSunSize, uCover;
      uniform vec3 uSun;
      varying vec3 vWay;
      ${AIR_GLSL}
      void main() {
        vec3 way = normalize(vWay);
        float depth = airAbove(cameraPosition.y, way.y) + uCover;
        vec3 light = hazeToward(way) * (1.0 - exp(-depth));
      #ifdef SUN
        float off = length(way - uSun); // 小さい角度では、角度(ラジアン)に等しい
        light += vec3(1.0, 0.93, 0.84) * exp(-depth) * (30.0 * smoothstep(1.06, 0.94, off / uSunSize) + 0.5 * exp(-off * 55.0) + 0.16 * exp(-off * 11.0));
      #endif
        vec3 color = pow(1.0 - exp(-light), vec3(1.0 / 2.2));
        // 暗い空のむらが、縞に見えないようにする
        color += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
        gl_FragColor = vec4(color, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const sky = new THREE.Mesh(UNIT, material);
  sky.frustumCulled = false;
  sky.renderOrder = -5;
  return sky;
}
