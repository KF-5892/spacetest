import * as THREE from 'three';
import type { Planet, SharedUniforms } from './planets';

// ============================================================
// 宇宙から見た地球。実際の観測から作った画像を球に貼る(作り方は tools/earth/globe.py)
//  - 地表は NASA の Blue Marble、夜の光は NASA の Black Marble
//  - 雲は NOAA の気象衛星が写した、2026年10月3日 正午(日本時間)の実際の雲
// group の座標では、北極が +Y。spin が0のとき、経度0度が +X、東経90度が -Z を向く。地軸は、group を回して傾ける
// ============================================================

const SMALL_SCREEN = 500; // 短い辺がこれより短い画面(px)では、雲の画像を小さいほうで済ませる
const CLOUD_DRIFT = 2e-5; // 雲が地面より東へ進む速さ(1秒あたり、地球の周に対する割合)

export interface Globe extends Planet {
  // 地軸のまわりの向き。大きくなるほど、東へ回る
  readonly spin: { angle: number };
  // 緯度と経度(度)の地点の、地球の中心から見た向き。地軸の傾きも入れる
  towards(lat: number, lon: number, out: THREE.Vector3): THREE.Vector3;
  // 内部を見せるために、経度 lon を真ん中にして、両側へ half ずつ切り開く(度。cutaway.ts)。half が0なら閉じる
  open(lon: number, half: number): void;
}

// 経度 lon の地点が、真上から見て向き azimuth(x 軸から z 軸へ回る角)に来るときの spin
export function spinFacing(lon: number, azimuth: number): number {
  return -THREE.MathUtils.degToRad(lon) - azimuth;
}

interface EarthMaps {
  day: THREE.Texture;
  cloud: THREE.Texture;
  night: THREE.Texture;
  since: { value: number }; // 画像を出し始めた時刻(uTime)。読み込むまでは、ずっと先
}

function loadMap(name: string, format: THREE.PixelFormat): { texture: THREE.Texture; loaded: Promise<void> } {
  const texture = new THREE.Texture();
  texture.format = format;
  texture.wrapS = THREE.RepeatWrapping;
  texture.flipY = false;
  texture.anisotropy = 4;
  const loaded = fetch(`${import.meta.env.BASE_URL}earth/${name}.webp`)
    .then((reply) => (reply.ok ? reply.blob() : Promise.reject(new Error(`${name}: ${reply.status}`))))
    .then((data) => createImageBitmap(data, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }))
    .then((image) => {
      texture.image = image;
      texture.needsUpdate = true;
    });
  return { texture, loaded };
}

// 地球は、ツアー、自由飛行、月の空に1つずつある。画像は1組を使い回す
let maps: EarthMaps | null = null;
function earthMaps(time: { value: number }): EarthMaps {
  if (maps) return maps;
  const small = Math.min(window.screen.width, window.screen.height) < SMALL_SCREEN;
  const day = loadMap('day', THREE.RGBAFormat);
  const cloud = loadMap(small ? 'cloud-small' : 'cloud', THREE.RedFormat);
  const night = loadMap('night', THREE.RedFormat);
  const since = { value: 1e9 };
  Promise.all([day.loaded, cloud.loaded, night.loaded]).then(() => { since.value = time.value; }, (error) => console.warn('地球の画像を読み込めませんでした', error));
  return (maps = { day: day.texture, cloud: cloud.texture, night: night.texture, since });
}

const VERT = /* glsl */ `
varying vec2 vMap; // 画像での位置。左上が北緯90度・西経180度
varying vec3 vNormalW;
varying vec3 vPosW;
void main() {
  vMap = vec2(uv.x, 1.0 - uv.y);
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vec4 at = modelMatrix * vec4(position, 1.0);
  vPosW = at.xyz;
  gl_Position = projectionMatrix * viewMatrix * at;
}
`;

const SURFACE_FRAG = /* glsl */ `
uniform sampler2D uDay, uCloud, uNight;
uniform float uSince, uTime;
uniform vec3 uLightDir, uAxis;
varying vec2 vMap;
varying vec3 vNormalW;
varying vec3 vPosW;

void main() {
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vPosW);
  float sun = dot(N, uLightDir);
  float facing = max(dot(N, V), 0.0);
  float high = max(sun, 0.0);
  float daylight = smoothstep(-0.12, 0.35, sun);
  // 日の低い所では、光が空気を長く通って赤くなる
  vec3 sunlight = 1.5 * high * exp(-vec3(0.03, 0.075, 0.18) / (high + 0.05));
  vec3 skylight = vec3(0.045, 0.075, 0.13) * daylight;

  float shown = clamp(uTime - uSince, 0.0, 1.0);
  vec3 map = mix(vec3(0.01, 0.05, 0.14), texture2D(uDay, vMap).rgb, shown);
  vec3 ground = pow(map, vec3(2.2)) * 2.3;
  float water = smoothstep(0.0, 0.06, map.b - 1.08 * max(map.r, map.g));

  // 雲と、日の側にある雲が落とす影
  vec2 air = vMap - vec2(uTime * ${CLOUD_DRIFT.toExponential()}, 0.0);
  vec3 across = cross(uAxis, N);
  vec3 east = normalize(across);
  vec2 toSun = vec2(dot(uLightDir, east) / max(length(across), 0.05) * 0.5, -dot(uLightDir, cross(N, east))) / 3.14159;
  float thick = texture2D(uCloud, air).r * shown;
  float ahead = texture2D(uCloud, air + toSun * 0.005 / (high + 0.3)).r * shown;
  float cover = smoothstep(0.03, 0.62, thick);

  vec3 light = ground * (sunlight * (1.0 - 0.6 * ahead) + skylight);
  // 海は、日の光を鏡のように返す
  vec3 H = normalize(uLightDir + V);
  float glint = pow(max(dot(N, H), 0.0), 130.0) * 0.38 + pow(max(dot(N, H), 0.0), 18.0) * 0.05;
  light += sunlight * glint * water * (1.0 - ahead);
  // 厚い雲ほど白い。日の側に、より厚い雲があれば陰になる
  vec3 white = (sunlight * (0.40 + 0.38 * thick) * (1.0 - 0.75 * clamp(ahead - thick + 0.06, 0.0, 0.6)) + 1.2 * skylight);
  light = mix(light, white, 0.96 * cover);

  float lamps = texture2D(uNight, vMap).r * shown;
  light += vec3(1.0, 0.62, 0.30) * 1.5 * lamps * lamps * smoothstep(0.02, -0.18, sun) * (1.0 - 0.8 * cover);

  // 縁に近いほど、手前の空気が青くかぶさる
  float edge = 1.0 - facing;
  light *= mix(vec3(1.0), vec3(0.55, 0.72, 0.9), pow(edge, 4.0));
  light += vec3(0.055, 0.15, 0.40) * (0.09 + 1.5 * edge * edge * edge) * daylight;

  gl_FragColor = vec4(pow(1.0 - exp(-1.9 * light), vec3(1.0 / 2.2)), 1.0);
}
`;

// 縁の外に見える空気。視線が地表にいちばん近づく所の高さで、濃さを決める
const AIR_TOP = 1.045; // 空気を描く球の、地球に対する大きさ。見やすいよう、実際(約1.016)より厚くしてある
const AIR_FRAG = /* glsl */ `
uniform vec3 uLightDir, uCenter;
uniform float uRadius;
varying vec3 vPosW;

void main() {
  vec3 dir = normalize(vPosW - cameraPosition);
  vec3 toCenter = uCenter - cameraPosition;
  vec3 nearest = dir * dot(toCenter, dir) - toCenter;
  float height = (length(nearest) / uRadius - 1.0) / ${(AIR_TOP - 1).toFixed(3)};
  float sun = dot(normalize(nearest), uLightDir);
  float day = smoothstep(-0.28, 0.30, sun);
  float fade = clamp(1.0 - height, 0.0, 1.0);
  float glow = exp(-4.2 * max(height, 0.0)) * fade * smoothstep(-0.35, 0.0, height);
  // 昼と夜の境では、低い所ほど赤く見える
  vec3 blue = vec3(0.20, 0.46, 1.0);
  vec3 dusk = vec3(1.0, 0.42, 0.16);
  float low = exp(-14.0 * max(height, 0.0)) * smoothstep(-0.25, -0.02, sun) * smoothstep(0.22, 0.0, sun);
  gl_FragColor = vec4((mix(blue, vec3(0.62, 0.82, 1.0), 0.6 * exp(-16.0 * max(height, 0.0))) * day + 0.5 * dusk * low) * glow, 1.0);
}
`;

// 球の経度の幅を縮めて、経度 centre の両側を half ずつ空ける(ラジアン)。half が0なら、もとの球に戻す
function openBall(ball: THREE.SphereGeometry, centre: number, half: number): void {
  const { radius, widthSegments: wide, heightSegments: tall } = ball.parameters;
  const { position, normal, uv } = ball.attributes;
  const across = half > 0 ? { from: centre + half, step: (2 * (Math.PI - half)) / wide } : { from: -Math.PI, step: (2 * Math.PI) / wide };
  for (let i = 0; i <= wide; i++) {
    const lon = across.from + i * across.step;
    const [x, z] = [Math.cos(lon), -Math.sin(lon)];
    for (let j = 0; j <= tall; j++) {
      const at = j * (wide + 1) + i;
      const r = Math.sin((j * Math.PI) / tall);
      normal.setXYZ(at, r * x, Math.cos((j * Math.PI) / tall), r * z);
      position.setXYZ(at, radius * normal.getX(at), radius * normal.getY(at), radius * normal.getZ(at));
      uv.setX(at, (lon + Math.PI + (j === 0 ? 0.5 : j === tall ? -0.5 : 0) * across.step) / (2 * Math.PI)); // 極では、三角形の頂点になる点を、真ん中に寄せる
    }
  }
  for (const attribute of [position, normal, uv]) attribute.needsUpdate = true;
}

// detail は形の細かさ。小さく映るだけなら粗くする(1画素より小さな三角形は、同じ画素を何度も計算させて重い)
export function createEarth(radius: number, shared: SharedUniforms, detail = 1): Globe {
  const group = new THREE.Group();
  const { day, cloud, night, since } = earthMaps(shared.uTime);
  const axis = { value: new THREE.Vector3() };
  const surface = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 128 * detail, 64 * detail),
    new THREE.ShaderMaterial({
      uniforms: {
        uDay: { value: day }, uCloud: { value: cloud }, uNight: { value: night }, uSince: since,
        uTime: shared.uTime, uLightDir: shared.uLightDir, uAxis: axis,
      },
      vertexShader: VERT,
      fragmentShader: SURFACE_FRAG,
    }),
  );
  surface.onBeforeRender = () => { axis.value.set(0, 1, 0).transformDirection(group.matrixWorld); };
  const center = { value: new THREE.Vector3() };
  const air = new THREE.Mesh(
    new THREE.SphereGeometry(radius * AIR_TOP * 1.002, 96 * detail, 48 * detail),
    new THREE.ShaderMaterial({
      uniforms: { uLightDir: shared.uLightDir, uCenter: center, uRadius: { value: radius } },
      vertexShader: VERT,
      fragmentShader: AIR_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  air.renderOrder = 2;
  air.onBeforeRender = () => { center.value.setFromMatrixPosition(air.matrixWorld); };
  group.add(surface, air);

  const spin = { angle: 0 };
  let opened = [0, 0]; // いま開いている所の、真ん中と、角度の半分
  return {
    group,
    spin,
    towards(lat, lon, out) {
      const [p, l] = [THREE.MathUtils.degToRad(lat), THREE.MathUtils.degToRad(lon) + spin.angle];
      return out.set(Math.cos(p) * Math.cos(l), Math.sin(p), -Math.cos(p) * Math.sin(l)).applyQuaternion(group.quaternion);
    },
    open(lon, half) {
      if (half === opened[1] && (lon === opened[0] || !half)) return;
      opened = [lon, half];
      for (const { geometry } of [surface, air]) openBall(geometry, THREE.MathUtils.degToRad(lon), THREE.MathUtils.degToRad(half));
    },
    update() {
      surface.rotation.y = spin.angle;
      if (opened[1]) air.rotation.y = spin.angle;
    },
  };
}
