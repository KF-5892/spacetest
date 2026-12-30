import * as THREE from 'three';
import { createNestedGrid, MORPH_GLSL, placeLevels } from '../nestedgrid';
import { BAKED_NOISE_GLSL } from '../noise';
import type { ViewWedge } from '../scatter';
import { AIR_GLSL } from './air';
import { CELLS, LAND_GLSL } from './land';
import type { CityName } from './palette';
import { GRAIN } from './solid';

// 街の地面と水面

const LEVELS = 8;
const HALF = 64; // 1段あたりの半径(セル数)。最も細かい段は 20m おき
const PICTURES = [10240, 40960, 163840]; // 衛星写真の、中心から端まで(m)

const FIELDS: Record<CityName, [number, number]> = { tokyo: [120, 55], newyork: [230, 150], paris: [360, 200] }; // 畑の大きさ(m)

// 衛星写真と、木や市街の割合。先に BAKED_NOISE_GLSL を並べておく。px は、画面(または地面の絵)の1画素に映る地面の幅
export const pictureGlsl = (city: CityName): string => /* glsl */ `
uniform sampler2D uPicture0, uPicture1, uPicture2, uCover, uCoverWide;
float inner(vec2 p, float half_) { return 1.0 - smoothstep(0.93, 0.99, max(abs(p.x), abs(p.y)) / half_); }
vec2 coverAt(vec2 p) {
  float a = inner(p, ${PICTURES[1].toFixed(1)});
  vec2 c = vec2(0.0);
  if (a < 1.0) c = texture2D(uCoverWide, p / ${(2 * PICTURES[2]).toFixed(1)} + 0.5).rg;
  if (a > 0.0) c = mix(c, texture2D(uCover, p / ${(2 * PICTURES[1]).toFixed(1)} + 0.5).rg, a);
  return c;
}
vec3 dice(vec2 c) {
  vec3 q = fract(vec3(c.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}
// 地点 p を、span ごとに向きの違う升目の座標に直す。r には、その場所の乱数を返す
vec2 turned(vec2 p, float span, out vec3 r) {
  vec2 zone = floor((p + 0.2 * span * noises(p / (1.3 * span)).xy) / span);
  r = dice(mod(zone, 211.0));
  float a = 3.1416 * r.x;
  return mat2(cos(a), sin(a), -sin(a), cos(a)) * (p - (zone + 0.5) * span);
}
vec4 pictureAt(vec2 p, float px) {
  float b = inner(p, ${PICTURES[0].toFixed(1)});
  if (b == 1.0) return texture2D(uPicture0, p / ${(2 * PICTURES[0]).toFixed(1)} + 0.5);
  float a = inner(p, ${PICTURES[1].toFixed(1)});
  // 粗い写真のぼけを、畑の区切りに置きかえる。区切りごとに、写真の1画素ぶんのずれの中から1つの色を選ぶので、全体の色合いは変わらない
  vec2 from = p;
  float tone = 1.0;
  float seen = (1.0 - smoothstep(14.0, 50.0, px)) * (1.0 - smoothstep(0.25, 0.65, coverAt(p).x));
  if (seen > 0.0) {
    vec3 r;
    vec2 q = turned(p, 1900.0, r) / (vec2(${FIELDS[city].map((v) => v.toFixed(1)).join(', ')}) * (0.75 + 0.7 * r.yz));
    float row = floor(q.y);
    vec3 pick = dice(vec2(floor(q.x * (0.7 + 0.6 * fract(row * 0.371)) + 0.37 * row), row) + 640.0 * r.yz);
    from += (pick.xy - 0.5) * seen * mix(420.0, 50.0, a);
    tone += (pick.z - 0.5) * 0.18 * seen;
  }
  vec4 c = vec4(0.0);
  if (a < 1.0) c = vec4(texture2D(uPicture2, from / ${(2 * PICTURES[2]).toFixed(1)} + 0.5).rgb * tone, texture2D(uPicture2, p / ${(2 * PICTURES[2]).toFixed(1)} + 0.5).a);
  if (a > 0.0) c = mix(c, vec4(texture2D(uPicture1, from / ${(2 * PICTURES[1]).toFixed(1)} + 0.5).rgb * tone, texture2D(uPicture1, p / ${(2 * PICTURES[1]).toFixed(1)} + 0.5).a), a);
  if (b > 0.0) c = mix(c, texture2D(uPicture0, p / ${(2 * PICTURES[0]).toFixed(1)} + 0.5), b);
  return c;
}
`;

// 街の水の色。川や港では、泥と藻で緑がかる
export const WATER_GLSL = /* glsl */ `
uniform sampler2D uNoise2;
uniform float uTime;
uniform vec3 uMurk;
vec3 waterLight(vec2 at, vec3 rel, float sun) {
  float d = length(rel);
  vec3 dir = rel / d;
  float px = d * 0.0011 / max(-dir.y, 0.05);
  // さざ波。遠くでは均されて、平らに見える
  vec2 slope = vec2(0.0);
  vec4 a = texture2D(uNoise2, at / 260.0 + uTime * vec2(0.0021, 0.0013));
  vec4 b = texture2D(uNoise2, at.yx / 97.0 - uTime * vec2(0.0043, -0.0031));
  vec4 c = texture2D(uNoise2, at / 31.0 + uTime * vec2(-0.0062, 0.0094));
  slope += (a.xy - 0.5) * 0.045 + (b.xy - 0.5) * 0.055 * (1.0 - smoothstep(2.0, 9.0, px)) + (c.xy - 0.5) * 0.075 * (1.0 - smoothstep(0.5, 3.0, px));
  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  float facing = max(dot(N, -dir), 0.02);
  float mirror = 0.02 + 0.98 * pow(1.0 - facing, 5.0);
  vec3 up = reflect(dir, N);
  up.y = abs(up.y) + 0.02;
  vec3 sky = skyLight(normalize(up));
  vec3 H = normalize(uSun - dir);
  float rough = 320.0 / (1.0 + 0.25 * px);
  float glint = pow(max(dot(N, H), 0.0), rough) * rough * 0.010;
  return mix(uMurk * (0.35 + 0.65 * sun), sky, min(mirror, 0.75)) + uSunlight * glint * sun;
}
`;

// 建物の形を置かない遠くの市街に、屋根と隙間の濃淡を付ける。平均は変えない
const ROOFS_GLSL = /* glsl */ `
vec3 roofs(vec3 stored, vec2 at, float px, float town) {
  float seen = town * (1.0 - smoothstep(3.0, 14.0, px));
  if (seen <= 0.0) return stored;
  vec3 r;
  vec2 p = turned(at, 700.0, r) / vec2(15.0, 12.0);
  p.x += 0.37 * floor(p.y);
  vec2 cell = floor(p), f = p - cell;
  r = dice(cell + 640.0 * r.yz);
  float w = px / 13.0;
  vec2 edge = smoothstep(vec2(0.10 - w), vec2(0.10 + w), f) * (1.0 - smoothstep(vec2(0.90 - w), vec2(0.90 + w), f));
  float roof = edge.x * edge.y;
  vec3 tone = 0.70 + 0.62 * r.x + 0.10 * (r.yzx - 0.5);
  return mix(stored, stored * mix(vec3(0.66), tone, roof), seen);
}
`;

export interface CityGround {
  mesh: THREE.Mesh;
  follow(camera: THREE.PerspectiveCamera, view: ViewWedge): void;
}

export function createCityGround(uniforms: Record<string, THREE.IUniform>, mapGlsl: string, sheets: number, city: CityName): CityGround {
  const grid = createNestedGrid(LEVELS, HALF);
  const placement = Array.from({ length: LEVELS }, () => new THREE.Vector4());
  const material = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uPlacement: { value: placement } },
    vertexShader: /* glsl */ `
      uniform vec4 uPlacement[${LEVELS}]; // 段ごとの中心。xy=カメラから見た位置, zw=格子番号
      varying vec2 vGround;
      varying vec3 vRel;
      int level;
      ${LAND_GLSL}
      float gridHeight(ivec2 g) { return landAtCell((g + ivec2(uPlacement[level].zw)) << level); }
      ${MORPH_GLSL}
      void main() {
        level = int(position.y);
        float spacing = ${CELLS[0].toFixed(1)} * float(1 << level);
        vec2 at = uPlacement[level].xy + position.xz * spacing;
        float h = morphedHeight(ivec2(position.xz), morphAmount(at, spacing * ${HALF.toFixed(1)}));
        vGround = cameraPosition.xz + at;
        vRel = vec3(at.x, h - sag(at) - cameraPosition.y, at.y);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vGround;
      varying vec3 vRel;
      uniform float uTreesEnd;
      ${AIR_GLSL}
      ${BAKED_NOISE_GLSL}
      ${pictureGlsl(city)}
      ${WATER_GLSL}
      ${ROOFS_GLSL}
      ${mapGlsl}
      void main() {
        float d = length(vRel);
        vec2 dx = dFdx(vGround), dy = dFdy(vGround);
        float px = sqrt(max(length(dx) * length(dy), 1e-8));
        vec3 N = normalize(cross(dFdx(vRel), dFdy(vRel)));
        if (N.y < 0.0) N = -N;
        float y = cameraPosition.y + vRel.y;
        int i = sheetFor(vGround, px);
        vec3 stored;
        float wet;
        float sun = 1.0, open = 1.0;
        vec4 seen;
        float out_ = i == ${sheets} ? 1.0 : leaving(vGround, i);
        if (i == ${sheets} || (i == ${sheets - 1} && out_ > 0.0)) seen = pictureAt(vGround, px);
        if (i < ${sheets}) {
          vec4 c = sheet(vGround, i);
          if (out_ > 0.0) c = mix(c, i == ${sheets - 1} ? vec4(seen.rgb, 0.6 * step(seen.a, 0.5)) : sheet(vGround, i + 1), out_);
          if (c.a > 0.8) discard; // 水面の形に切り抜く。水は、別の面として下に描く
          stored = c.rgb;
          wet = smoothstep(0.25, 0.35, c.a);
          sun = sunReaches(vGround, y, vec2(0.0), 0.35);
          open = 1.0 - 0.62 * pow(nearWall(vGround), 1.6);
          sun = mix(sun, 1.0, i == ${sheets - 1} ? out_ : 0.0);
          // 木を描かない遠くの林では、木の影も落とさない。衛星写真の色に、林の中の影がもう入っている
          float bare = smoothstep(0.5, 0.95, d / uTreesEnd);
          if (bare > 0.0) sun = mix(sun, 1.0, bare * smoothstep(0.15, 0.6, coverAt(vGround).x));
          // 近くでは、粒のむらを足す
          float close = 1.0 - smoothstep(0.02, 0.16, px);
          if (close > 0.0) stored *= 1.0 + close * (0.11 * noises(vGround * 2.9).x + 0.09 * noises(vGround * 9.0).y);
        } else {
          stored = seen.rgb;
          wet = step(seen.a, 0.5);
          vec2 share = coverAt(vGround);
          stored *= 1.0 + 0.16 * noises(vGround * 0.05).x * (1.0 - smoothstep(4.0, 16.0, px));
          if (share.x > 0.1) stored *= 1.0 + share.x * (1.0 - smoothstep(12.0, 60.0, px)) * (0.30 * noises(vGround * 0.013).x + 0.22 * noises(vGround * 0.0041).y);
          stored = roofs(stored, vGround, px, smoothstep(0.25, 0.7, share.y));
        }
        vec3 light;
        if (wet > 0.0) {
          light = waterLight(vGround, vRel, sun);
          if (wet < 1.0) light = mix(lit(0.45 * stored * stored, N, sun, open), light, wet);
        } else light = lit(0.45 * stored * stored, N, sun, open);
        gl_FragColor = vec4(develop(throughAir(light, vRel)), 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(grid.geometry, [material]);
  mesh.frustumCulled = false; // 頂点はシェーダで動かす
  mesh.renderOrder = 1; // 建物に隠れない所だけを塗る
  return {
    mesh,
    follow(camera, view) {
      grid.aim(view);
      placeLevels(placement, CELLS[0], camera.position);
    },
  };
}

// 地図の形に合わせた水面。1km 四方ごとに1枚
export function createPoolMaterial(uniforms: Record<string, THREE.IUniform>, mapGlsl: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vRel;
      varying vec2 vGround;
      ${LAND_GLSL}
      void main() {
        vGround = position.xy * ${GRAIN} + modelMatrix[3].xz;
        vRel = vec3(vGround.x, position.z * 0.25, vGround.y) - cameraPosition;
        vRel.y -= sag(vRel.xz);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vRel;
      varying vec2 vGround;
      ${AIR_GLSL}
      ${WATER_GLSL}
      ${mapGlsl}
      void main() {
        float sun = sunReaches(vGround, cameraPosition.y + vRel.y, vec2(0.0), 0.3);
        gl_FragColor = vec4(develop(throughAir(waterLight(vGround, vRel, sun), vRel)), 1.0);
      }
    `,
    side: THREE.DoubleSide,
  });
}
