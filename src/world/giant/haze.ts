import * as THREE from 'three';

// 巨大惑星の空気。水素の分子が青い光ほど強く散らし、その下では、メタンが赤い光を吸う。雲と空で、同じ式を使う

// 次の uniform を使う。長さは m、色は線形で、赤・緑・青
export const HAZE_GLSL = /* glsl */ `
uniform float uRadius, uFall; // 高さ0の面の半径。空気の濃さが 1/2.7 になる高さ
uniform vec3 uThin;           // カメラの高さでの、1 mあたりの光のさえぎられ方
uniform vec3 uSun;            // 太陽の向き
uniform vec3 uGlow, uDeep;    // 厚い空気の明るさ。横や上を見るときと、真下を見るときに何分の1になるか
uniform float uShine;         // カメラに届く日ざし。雲の上で1
uniform float uGrey;          // 1なら、色を付けずに描く(メタンの波長)
uniform vec2 uFog;            // 雲の中の、明るさと、1 mあたりの濃さ
uniform vec4 uFogAt;          // 雲の中のむらが、カメラの所で、模様のどこに当たるか。大小2つ
uniform sampler2D uPuffs, uFlow;
varying vec3 vMilk;           // 雲の中の色

// カメラから dy だけ高い所まで、長さ s を見通したときの空気の量。カメラの高さの濃さで測る
float airAlong(float dy, float s) {
  float t = max(dy / uFall, -12.0);
  return s * (abs(t) < 0.02 ? 1.0 - 0.5 * t : (1.0 - exp(-t)) / t);
}

// 宇宙まで見通したときの空気の量。mu は向きの上下(真上が1)。惑星の丸みに沿った空気の層を通る長さは、チャップマン関数の近似で求める
float airOut(float mu) {
  float x0 = (uRadius + cameraPosition.y) / uFall;
  float c0 = sqrt(1.5707963 * x0);
  float up = uFall * c0 / ((c0 - 1.0) * abs(mu) + 1.0);
  if (mu >= 0.0) return up;
  float x1 = x0 * sqrt(1.0 - mu * mu);
  return 2.0 * uFall * exp(min(x0 - x1, 5.0)) * sqrt(1.5707963 * x1) - up;
}

vec3 glowToward(vec3 way) {
  float c = dot(way, uSun);
  float ahead = max(c, 0.0);
  ahead *= ahead;
  ahead *= ahead;
  return uGlow / (1.0 + uDeep * max(-way.y, 0.0)) * (0.85 + 0.25 * c * c + uShine * (0.35 * ahead * ahead + 0.8 * pow(ahead, 24.0)));
}

// 雲の中にいるときの、まわりの明るさ。上ほど明るく、むらが後ろへ流れる
vec3 milkToward(vec3 way) {
  vec2 flat2 = way.xz / (abs(way.y) + 0.5);
  float patch2 = 0.6 * texture2D(uFlow, uFogAt.xy + 0.21 * flat2).a + 0.4 * texture2D(uFlow, uFogAt.zw - 0.47 * flat2.yx).r;
  return vMilk * uFog.x * (0.78 + 0.4 * patch2) * (1.0 + 0.34 * way.y + 0.5 * uShine * pow(max(dot(way, uSun), 0.0), 10.0));
}

// 雲の中では、近い所までしか見えない
vec3 inFog(vec3 light, vec3 way, float s) {
  return uFog.y > 0.0 ? mix(milkToward(way), light, exp(-uFog.y * min(s, 5000.0))) : light;
}

// dy だけ高く、s だけ離れた所から来る光が、空気と雲の中のもやを通ってくる
vec3 throughAir(vec3 light, vec3 way, float dy, float s) {
  vec3 clear = exp(-uThin * airAlong(dy, s));
  return inFog(light * clear + glowToward(way) * (1.0 - clear), way, s);
}

vec3 developed(vec3 light) {
  vec3 color = pow(1.0 - exp(-mix(light, vec3(dot(light, vec3(0.3, 0.6, 0.1))), uGrey)), vec3(1.0 / 2.2));
  // なだらかな所のむらが、縞に見えないようにする
  return color + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}
`;

// 雲の中の色。カメラの所の、惑星の地図の色か、決めた色
export const MILK_GLSL = /* glsl */ `
uniform sampler2D uMap;
uniform vec2 uHere;   // カメラの真下の、地図での位置
uniform vec4 uMist;   // 決めた色と、それを使う割合
uniform float uBright;
varying vec3 vMilk;
vec3 milkHere() { return mix(pow(textureLod(uMap, uHere, 2.0).rgb, vec3(2.2)) * 2.0 * uBright, uMist.rgb, uMist.a); }
`;

// 土星の輪。輪の面は赤道の面で、カメラは、その面から外れた所にある。長さは、惑星の赤道半径を1とする
const RINGS_GLSL = /* glsl */ `
uniform sampler2D uTone, uVeil; // 輪の色と、光をさえぎる割合(rings.ts)
uniform vec3 uReach;            // 輪の画像の、内側と外側の端。z は、惑星の、赤道半径に対する極半径
uniform vec3 uPole, uHome;      // 北極の向きと、惑星の中心から見たカメラの位置

vec3 ringToward(vec3 way) {
  float rise = dot(way, uPole), over = dot(uHome, uPole);
  float far = -over / (abs(rise) < 1e-5 ? 1e-5 : rise);
  vec3 at = uHome + far * way;
  float share = (length(at) - uReach.x) / (uReach.y - uReach.x);
  float wide = max(fwidth(share), 1e-5); // ほかの画素と比べるので、途中で抜ける前に求める
  if (far <= 0.0 || share <= 0.0 || share >= 1.0) return vec3(0.0);
  // rings.ts と同じ計算。日の当たる面を見ているときは照り返し、そうでないときは透けてくる光
  float lod = log2(max(wide * float(textureSize(uTone, 0).x), 1.0));
  vec3 tone = pow(textureLod(uTone, vec2(share, 0.5), lod).rgb, vec3(2.2)) * 1.125;
  float depth = -log(max(1.0 - textureLod(uVeil, vec2(share, 0.5), lod).r, 0.004));
  float m = max(abs(rise), 0.02), sun = dot(uSun, uPole), m0 = max(abs(sun), 0.02);
  float back = m0 / (m + m0) * (1.0 - exp(-depth * (1.0 / m + 1.0 / m0)));
  float through = abs(m - m0) < 0.01 ? depth / m * exp(-depth / m) : m0 / (m - m0) * (exp(-depth / m) - exp(-depth / m0));
  float light = (over * sun > 0.0 ? back : through) / (0.5 * (1.0 - exp(-4.6 * max(depth, 0.004))));
  vec3 d = uSun + uPole * sun * (1.0 / uReach.z - 1.0); // 本体の影
  float b = dot(at, d), gap = b * b - dot(d, d) * (dot(at, at) - 1.0);
  if (b < 0.0) light *= 1.0 - smoothstep(-0.01, 0.03, gap);
  return tone * light * smoothstep(0.0, wide, min(share, 1.0 - share));
}
`;

const UNIT = new THREE.SphereGeometry(1, 48, 24);

export function createHazeSky(uniforms: Record<string, THREE.IUniform>, rings: boolean): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  const material = new THREE.ShaderMaterial({
    defines: rings ? { RINGS: '' } : {},
    uniforms,
    vertexShader: /* glsl */ `
      ${MILK_GLSL}
      varying vec3 vWay;
      void main() {
        vMilk = milkHere();
        vWay = position;
        gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0)).xyww; // どの雲より奥に描く
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uSunSize;
      varying vec3 vWay;
      ${HAZE_GLSL}
      #ifdef RINGS
      ${RINGS_GLSL}
      #endif
      void main() {
        vec3 way = normalize(vWay);
        vec3 clear = exp(-uThin * airOut(way.y));
        vec3 light = glowToward(way) * (1.0 - clear);
      #ifdef RINGS
        light += ringToward(way) * clear;
      #endif
        float off = length(way - uSun); // 小さい角度では、角度(ラジアン)に等しい
        light += vec3(1.0, 0.95, 0.88) * clear * uShine * (40.0 * smoothstep(1.4, 0.6, off / uSunSize) + 0.9 * exp(-off * 160.0) + 0.22 * exp(-off * 26.0) + 0.05 * exp(-off * 7.0));
        gl_FragColor = vec4(developed(inFog(light, way, 5000.0)), 1.0);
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
