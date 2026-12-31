import * as THREE from 'three';
import { BAKED_NOISE_GLSL } from '../noise';
import { AIR_GLSL } from './air';
import { LAND_GLSL } from './land';
import type { CityName } from './palette';
import { DECK, FLAT_ROOF, GRAIN, MACHINE, QUAY, QUIET, SLATE, STACK, TILES, TIMBER, ZINC } from './solid';
import type { SolidData } from './solid';
import { FLATS, GLASS, HOUSE, MASONRY, MONUMENT, OFFICE, SHED, SHOP, STONE } from './unpack';

// 建物の壁と屋根。窓は画像ではなく、壁に沿った位置と高さから計算して描く。
// 遠くで窓が画素より小さくなったら、窓と壁の色の平均になる(ちらつかない)

export function solidGeometry({ place, paint, index }: SolidData, half: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const buffer = new THREE.InterleavedBuffer(place, 8);
  geometry.setAttribute('place', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
  geometry.setAttribute('wall', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
  geometry.setAttribute('paint', new THREE.BufferAttribute(paint, 4, true));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  let top = 0;
  for (let i = 1; i < place.length; i += 8) top = Math.max(top, place[i]);
  top *= GRAIN;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, top / 2, 0), Math.hypot(half * 1.45, top / 2 + 10));
  return geometry;
}

const WINDOW_GLSL = /* glsl */ `
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
// 周期1で繰り返す [a, b] の帯が、幅 w の範囲に占める割合
float stripes(float x, float a, float b, float w) {
  vec2 t = x + vec2(0.5, -0.5) * w;
  vec2 full = floor(t) * (b - a) + clamp(t - floor(t) - a, 0.0, b - a);
  return (full.x - full.y) / w;
}
float band(float x, float a, float b, float w) { return clamp((min(x + 0.5 * w, b) - max(x - 0.5 * w, a)) / w, 0.0, 1.0); }

`;

// 窓ガラスに映る景色。通りの向かいと、その奥に、架空の建物の列があるとみなして映す
const mirrorGlsl = (city: CityName) => {
  const [near, far] = { tokyo: ['14.0 + 34.0 * n * n', '26.0 + 70.0 * n * n'], newyork: ['18.0 + 60.0 * n * n', '40.0 + 130.0 * n * n'], paris: ['19.0 + 4.0 * n', '19.0 + 6.0 * n'] }[city];
  const wall = {
    tokyo: 'mix(vec3(0.80, 0.79, 0.76), n2 < 0.3 ? vec3(0.62, 0.50, 0.42) : vec3(0.62, 0.65, 0.68), step(0.45, n2) + step(n2, 0.3))',
    newyork: 'n2 < 0.35 ? vec3(0.60, 0.36, 0.28) : n2 < 0.7 ? vec3(0.80, 0.72, 0.60) : vec3(0.55, 0.60, 0.65)',
    paris: 'vec3(0.86, 0.81, 0.71) * (0.92 + 0.12 * n2)',
  }[city];
  return /* glsl */ `
vec3 board(float n) {
  return n < 0.2 ? vec3(0.78, 0.16, 0.16) : n < 0.4 ? vec3(0.13, 0.30, 0.66) : n < 0.55 ? vec3(0.90, 0.88, 0.84) : n < 0.7 ? vec3(0.92, 0.66, 0.20) : n < 0.84 ? vec3(0.10, 0.12, 0.20) : vec3(0.16, 0.52, 0.56);
}
vec3 mirrored(vec3 dir, vec3 N, vec3 at, float ground, float away, float angle) {
  vec3 r = reflect(dir, N);
  vec3 seen = skyLight(vec3(r.x, max(r.y, 0.02), r.z));
  float cloud = smoothstep(0.02, 0.35, noises(r.xz / (max(r.y, 0.0) + 0.3) * 1.3).x);
  seen = mix(seen, vec3(0.85, 0.88, 0.92), 0.55 * cloud);
  float ahead = max(dot(r, N), 0.03);
  vec2 side = vec2(-N.z, N.x);
  float slope = dot(r.xz, side) / ahead, rise = r.y / ahead;
  float along = dot(at.xz, side), h = at.y - ground;
  float sunlit = max(-dot(N, uSun), 0.0);
  vec3 shone = uSunlight * sunlit * 0.60 + vec3(0.30, 0.35, 0.44);
  for (int row = 1; row >= 0; row--) {
    float gap = row == 0 ? 24.0 : 88.0;
    float s = along + slope * gap, t = h + rise * gap;
    float ws = max((away + gap / ahead) * angle / ahead, 0.01), wt = max((away + gap / ahead) * angle * 1.2, 0.01);
    float lot = row == 0 ? 19.0 : 31.0;
    float id = floor(s / lot);
    float n = hash(vec2(id, 5.0 + float(row))), n2 = hash(vec2(id, 23.0 + float(row)));
    float top = row == 0 ? ${near} : ${far};
    float deep = lot;                        // 奥行き。上から見下ろす向きなら、屋根が映る
    float over = step(h + rise * (gap + deep), top) * step(rise, 0.0);
    vec3 stored = ${wall};
    stored *= 1.0 - 0.62 * stripes(t / 3.5, 0.24, 0.74, wt / 3.5) * stripes(s / 2.7, 0.22, 0.80, ws / 2.7) * smoothstep(3.0, 5.0, t);
    vec3 wall_ = 0.45 * stored * stored * shone * mix(0.55, 1.0, smoothstep(0.0, 18.0, t));
    vec3 roof = vec3(0.12, 0.12, 0.125) * (uSunlight * 0.62 + 0.4);
    vec3 street = vec3(0.055, 0.056, 0.06) * (uSunlight * 0.3 + 0.4);
    float front = clamp((top - t) / wt + 0.5, 0.0, 1.0);
    vec3 row_ = mix(street, wall_, clamp(t / wt + 0.5, 0.0, 1.0));
    seen = mix(mix(seen, roof, over), row_, front);
  }
  return seen;
}
`;
};

export function createSolidMaterial(uniforms: Record<string, THREE.IUniform>, mapGlsl: string, city: CityName, reach: { value: THREE.Vector2 }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uFade: reach },
    vertexShader: /* glsl */ `
      attribute vec4 place;
      attribute vec4 wall;
      attribute vec4 paint;
      uniform vec2 uFade; // この距離で、地面に沈めて消す
      varying vec3 vRel;
      varying vec4 vAt; // 世界の座標と、壁に沿った位置
      flat varying vec4 vFacts; // 足もとの標高, 壁の幅, 壁の上端, 面の種類と乱数
      flat varying vec4 vPaint;
      ${LAND_GLSL}
      void main() {
        vec3 p = place.xyz * ${GRAIN} + modelMatrix[3].xyz;
        vFacts = vec4(wall.xyz * ${GRAIN}, wall.w);
        vPaint = paint;
        vAt = vec4(p, place.w * ${GRAIN});
        vec2 away = p.xz - cameraPosition.xz;
        float sunk = smoothstep(uFade.x, uFade.y, length(away));
        p.y = mix(p.y, min(p.y, vFacts.x - 4.0), sunk) - sag(away);
        vRel = p - cameraPosition;
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vRel;
      varying vec4 vAt;
      flat varying vec4 vFacts;
      flat varying vec4 vPaint;
      uniform vec3 uScreens; // 広告の画面が集まる所。xy=中心, z=広がり(m)
      uniform float uClock;
      ${AIR_GLSL}
      ${BAKED_NOISE_GLSL}
      ${mapGlsl}
      ${WINDOW_GLSL}
      ${mirrorGlsl(city)}
      void main() {
        int look = int(vFacts.w + 0.5);
        int kind = look & 31;
        float seed = float(look >> 5);
        vec3 N = normalize(cross(dFdx(vRel), dFdy(vRel)));
        float upright = 1.0 - smoothstep(0.1, 0.3, abs(N.y));
        if (upright > 0.5 && vFacts.y > 0.0) {
          float a = vPaint.a * ${((255 / 256) * 2 * Math.PI).toFixed(6)};
          N = vec3(cos(a), 0.0, sin(a));
        }
        vec3 dir = normalize(vRel);
        float y = vAt.y;
        float h = y - vFacts.x;
        float x = vAt.w;
        float span = vFacts.y, tall = vFacts.z - vFacts.x;
        float wx = max(fwidth(x), 1e-3), wy = max(fwidth(y), 1e-3);
        vec3 stored = vPaint.rgb;      // 壁の色
        vec3 pane = vec3(0.0);         // 窓の割合, 窓枠の割合, カーテンの明るさ
        float mirror = 0.05;           // 窓を正面から見たときの、映り込みの強さ
        vec3 tint = vec3(1.0);         // 映り込みの色
        float r1 = hash(vec2(seed, 3.0)), r2 = hash(vec2(seed, 17.0)), r3 = hash(vec2(seed, 41.0));
        float open = upright > 0.5 ? mix(0.55, 1.0, smoothstep(0.0, 20.0, h)) : mix(0.8, 1.0, smoothstep(2.0, 16.0, h));
        vec4 dirt = noises(vec2(vAt.x + vAt.z, y * 0.35) * 0.11 + seed);
        float slack = 0.5;
        vec3 warp = vec3(0.0); // ガラスは1枚ごとに、わずかに傾いている

        if (kind <= ${STONE} && upright > 0.5 && span > 0.0) {
          // ---- 窓の並ぶ壁
          bool quiet = kind == ${STONE} && seed == ${QUIET}.0; // 宮殿や役所。階が高く、1階に店がない
          float low = quiet || kind == ${HOUSE} ? 0.0 : kind == ${STONE} ? 4.3 : kind == ${FLATS} ? 3.2 : 4.0; // 1階の高さ
          float storey = kind == ${HOUSE} ? 2.8 : kind == ${FLATS} ? 3.0 : kind == ${SHOP} ? 3.3 : quiet ? 4.6 : kind == ${STONE} ? 3.35 : kind == ${MASONRY} ? 3.4 + 0.3 * r1 : 3.9;
          if (tall < low + 2.5) low = 0.0;
          float floors = max(1.0, floor((tall - low - 0.4) / storey + 0.5));
          storey = (tall - low - 0.4) / floors;
          float bay = kind == ${HOUSE} ? 2.9 : kind == ${FLATS} ? 3.3 + 0.8 * r2 : kind == ${SHOP} ? 1.9 + 1.6 * r2 : quiet ? 3.7 : kind == ${STONE} ? 2.25 + 0.35 * r2 : kind == ${MASONRY} ? 2.2 + 0.9 * r2 : kind == ${GLASS} ? 1.5 : 1.6 + 1.6 * r2;
          float bays = max(1.0, floor((span - 0.5) / bay + 0.5));
          float width = (span - 0.5) / bays;
          float u = (x - 0.25) / width, v = (h - low) / storey;
          float wu = wx / width, wv = wy / storey;
          vec2 cell = vec2(floor(u), floor(v));
          float near = 1.0 - smoothstep(0.25, 0.75, max(wu, wv)); // 窓ひとつひとつを見分けられるか
          float luck = hash(cell + seed * 7.0 + vPaint.a * 91.0);
          float inRow = step(0.0, u) * step(u, bays) * step(0.0, v) * step(v, floors);
          bool front = span > 1.6;
          float bend = (kind == ${GLASS} ? 0.012 : 0.03) * near;
          warp = vec3(-N.z, 0.0, N.x) * (luck - 0.5) * bend + vec3(0.0, (fract(luck * 57.0) - 0.5) * bend, 0.0);
          vec4 box = vec4(0.2, 0.8, 0.25, 0.75);
          float frame = 0.03;
          float rail_ = 0.0; // 窓の前の、鉄の手すり
          float curtain = mix(0.24, luck < 0.35 ? 0.62 : luck < 0.6 ? 0.22 : 0.05, near);
          if (kind == ${HOUSE}) {
            float has = mix(0.6, step(luck, 0.62), near);
            box = vec4(0.22, 0.76, 0.36, 0.78);
            pane.x = has;
            stored *= 1.0 - 0.10 * near * stripes(h / 0.22, 0.0, 0.12, wy / 0.22);
          } else if (kind == ${SHOP}) {
            box = r1 < 0.5 ? vec4(0.06, 0.94, 0.30, 0.80) : vec4(0.16, 0.84, 0.28, 0.80);
            pane.x = 1.0;
          } else if (kind == ${FLATS}) {
            if (span > 11.0) {
              // バルコニー。手すりの上に、奥まった窓が見える
              float rail = stripes(v, 0.0, 0.36, wv);
              float slab = stripes(v, 0.93, 1.0, wv);
              float split = stripes(u * 0.5, 0.0, 0.035, wu * 0.5);
              stored = mix(stored * (r3 < 0.5 ? 1.0 : 0.86), min(vPaint.rgb * 1.08, 1.0), max(rail, slab));
              open *= mix(0.50, 1.0, max(max(rail, slab), split));
              box = vec4(0.10, 0.90, 0.36, 0.86);
              pane.x = 1.0 - split;
              slack = -0.2 - 0.9 * (1.0 - max(rail, slab)) * near;
            } else {
              box = vec4(0.36, 0.64, 0.38, 0.78);
              pane.x = mix(0.5, step(luck, 0.5), near);
            }
          } else if (kind == ${OFFICE}) {
            float pier = r3 < 0.6 ? stripes(u / 4.0, 0.0, 0.10, wu / 4.0) : 0.0;
            box = r1 < 0.45 ? vec4(0.03, 0.97, 0.28, 0.84) : vec4(0.12, 0.88, 0.18, 0.86);
            pane.x = 1.0 - pier;
            mirror = 0.16;
          } else if (kind == ${GLASS}) {
            box = vec4(0.03, 0.97, 0.03, 0.97);
            pane.x = 1.0;
            mirror = 0.30 + 0.20 * r1;
            tint = mix(vec3(1.0), 0.45 + 0.8 * vPaint.rgb, 0.8);
            stored *= 0.8;
            curtain = mix(0.04, 0.10 * luck, near) + 0.10 * stripes(v, 0.0, 0.24, wv);
          } else if (kind == ${MASONRY}) {
            box = vec4(0.27, 0.73, 0.24, 0.76);
            pane.x = 1.0;
            float brick = near * (1.0 - smoothstep(0.02, 0.09, wy));
            stored *= 1.0 - 0.14 * brick * stripes(h / 0.075 / 3.0, 0.0, 0.25, wy / 0.225);
            // 窓の上下の、明るい石
            float sill = stripes(u, 0.22, 0.78, wu) * (stripes(v, 0.18, 0.24, wv) + stripes(v, 0.76, 0.84, wv));
            stored = mix(stored, vec3(0.80, 0.76, 0.69), 0.65 * sill);
          } else {
            box = quiet ? vec4(0.31, 0.69, 0.16, 0.76) : vec4(0.25, 0.75, 0.07, 0.76);
            pane.x = 1.0;
            frame = 0.05;
            // 2階と、上から2つめの階に、鉄の手すりのバルコニーが続く
            float line = !quiet && (cell.y == 1.0 || cell.y == floors - 2.0) ? 1.0 : 0.0;
            float iron = band(fract(v), 0.02, 0.30, wv) * line;
            float bars = mix(0.45, stripes(x / 0.16, 0.0, 0.35, wx / 0.16), 1.0 - smoothstep(0.05, 0.16, wx));
            stored *= 1.0 - 0.16 * stripes(v, 0.95, 1.0, wv);
            stored *= 1.0 - near * 0.05 * stripes(h / 0.42, 0.0, 0.08, wy / 0.42);
            rail_ = iron * bars;
            stored = mix(stored, vec3(0.17, 0.18, 0.19), 0.8 * rail_);
          }
          float glass = stripes(u, box.x, box.y, wu) * stripes(v, box.z, box.w, wv) * pane.x * inRow * float(front);
          float outer = stripes(u, box.x - frame, box.y + frame, wu) * stripes(v, box.z - frame, box.w + frame, wv) * pane.x * inRow * float(front);
          pane = vec3(glass, max(outer - glass, 0.0), curtain) * vec3(vec2(1.0 - 0.85 * rail_), 1.0);

          // 1階は店や玄関
          if (low > 0.0 && h < low) {
            float shopBay = max(3.0, span / max(1.0, floor(span / 5.0)));
            float s = x / shopBay, ws = wx / shopBay;
            float n = hash(vec2(floor(s), seed + 5.0));
            float glassy = stripes(s, 0.05, 0.95, ws) * band(h, 0.25, 2.85, wy);
            pane = vec3(glassy * float(front), 0.0, 0.20 + 0.45 * n);
            if (kind != ${OFFICE} && kind != ${GLASS} && kind != ${FLATS}) {
              // 看板や日よけ。色だけで、文字は描かない
              vec3 sign_ = n < 0.18 ? vec3(0.72, 0.16, 0.13) : n < 0.34 ? vec3(0.15, 0.32, 0.60) : n < 0.48 ? vec3(0.86, 0.68, 0.20) : n < 0.62 ? vec3(0.16, 0.42, 0.30) : n < 0.8 ? vec3(0.88, 0.87, 0.84) : vec3(0.22, 0.22, 0.24);
              stored = mix(stored * 0.8, sign_, band(h, 2.95, 3.75, wy) * stripes(s, 0.03, 0.97, ws));
            } else stored *= 0.85;
            open *= 0.8;
          }
          ${city === 'tokyo' ? `// 雑居ビルの、縦に並ぶ看板
          if (kind == ${SHOP} && r3 < 0.55 && h > 4.6 && h < tall - 1.5) {
            float strip = r2 < 0.5 ? band(x, 0.15, 1.25, wx) : band(x, span - 1.25, span - 0.15, wx);
            float t = (h - 4.6) / 2.7;
            float n = hash(vec2(floor(t), seed + 77.0));
            vec3 board = n < 0.2 ? vec3(0.80, 0.20, 0.16) : n < 0.36 ? vec3(0.16, 0.36, 0.68) : n < 0.52 ? vec3(0.93, 0.76, 0.22) : n < 0.64 ? vec3(0.20, 0.52, 0.34) : vec3(0.92, 0.91, 0.88);
            float on = strip * stripes(t, 0.05, 0.95, wy / 2.7) * step(3.0, span);
            stored = mix(stored, board, on);
            pane.xy *= 1.0 - on;
          }` : ''}
          // 屋上の手すり壁と、軒の飾り
          float crown = band(h, tall - (kind == ${MASONRY} || kind == ${STONE} ? 0.9 : 0.45), tall + 1.0, wy);
          stored = mix(stored, min(stored * 1.12 + 0.03, 1.0), crown);
          pane.xy *= 1.0 - crown;
          stored *= 1.0 + 0.05 * dirt.x - 0.06 * (1.0 - smoothstep(0.0, 1.2, h));
        } else if (kind == ${SHED} && upright > 0.5) {
          stored *= 1.0 - 0.10 * stripes(x / 0.5, 0.0, 0.4, wx / 0.5);
          float win = band(h, tall - 2.2, tall - 1.0, wy) * stripes(x / 3.4, 0.12, 0.88, wx / 3.4) * step(r1, 0.6);
          float door = band(h, 0.0, min(4.2, 0.7 * tall), wy) * stripes(x / 11.0, 0.3, 0.68, wx / 11.0) * step(9.0, span);
          stored = mix(stored, stored * vec3(0.72, 0.76, 0.80), door);
          pane = vec3(win, 0.0, 0.1);
          stored *= 1.0 + 0.08 * dirt.x;
        } else if (kind == ${MONUMENT} && upright > 0.5) {
          float course = stripes(h / 0.6, 0.0, 0.06, wy / 0.6);
          float bay = stripes(x / 4.2, 0.30, 0.70, wx / 4.2) * band(h / max(tall, 1.0), 0.18, 0.80, wy / max(tall, 1.0)) * step(6.0, span) * step(7.0, tall);
          stored *= (1.0 - 0.12 * course) * (1.0 - 0.20 * bay) * (1.0 + 0.10 * dirt.x);
        } else if (kind == ${FLAT_ROOF}) {
          vec4 n = noises(vAt.xz * 0.16 + seed);
          vec4 fine = noises(vAt.xz * 1.1);
          stored = mix(stored, vec3(dot(stored, vec3(0.333))), 0.25) * (1.0 + 0.14 * n.x + 0.07 * fine.x) * (0.86 + 0.30 * r1);
        } else if (kind == ${TILES}) {
          float rows = stripes(y / 0.16, 0.0, 0.3, max(fwidth(y), 1e-3) / 0.16);
          vec3 roof = r1 < 0.4 ? vec3(0.40, 0.42, 0.45) : r1 < 0.62 ? vec3(0.46, 0.36, 0.31) : r1 < 0.76 ? vec3(0.34, 0.40, 0.50) : r1 < 0.9 ? vec3(0.55, 0.53, 0.50) : vec3(0.42, 0.46, 0.38);
          stored = mix(stored, ${city === 'paris' ? 'mix(vec3(0.62, 0.40, 0.31), vec3(0.45, 0.46, 0.48), step(0.55, r1))' : 'roof'}, 0.72) * (1.0 - 0.16 * rows) * (1.0 + 0.10 * noises(vAt.xz * 0.6).x);
        } else if (kind == ${SLATE}) {
          // 屋根裏部屋の窓
          float bays = max(1.0, floor(span / 2.4 + 0.5));
          float u = x / span * bays, wu = wx / span * bays;
          float v = clamp((y - vFacts.z + (vFacts.z - vFacts.x) * 0.0) , -20.0, 20.0);
          float rise = 1.0;
          float t = (vFacts.z - y);
          float dorm = stripes(u, 0.30, 0.70, wu) * band(t, 1.6, 3.6, wy) * step(2.0, span);
          float edge = stripes(u, 0.24, 0.76, wu) * band(t, 1.35, 3.8, wy) * step(2.0, span);
          stored = mix(vec3(0.44, 0.47, 0.52), vPaint.rgb, 0.25) * (1.0 + 0.10 * dirt.x);
          pane = vec3(dorm, max(edge - dorm, 0.0), 0.12);
        } else if (kind == ${ZINC}) {
          vec3 metal = ${city === 'paris' ? 'vec3(0.60, 0.635, 0.675)' : 'mix(vec3(0.62, 0.64, 0.65), vPaint.rgb, 0.6)'};
          float seam = span > 0.0 && N.y < 0.995 ? stripes(x / 0.7, 0.0, 0.1, wx / 0.7) : 0.0; // 平らな所には、つぎ目を描かない
          stored = mix(metal, vPaint.rgb, 0.35) * (1.0 - 0.22 * seam) * (1.0 + 0.12 * noises(vAt.xz * 0.23).x + 0.06 * dirt.y);
        } else if (kind == ${MACHINE}) {
          stored *= upright > 0.5 ? 1.0 - 0.25 * stripes(h / 0.3, 0.0, 0.4, wy / 0.3) * step(r1, 0.5) : 0.95;
        } else if (kind == ${STACK}) {
          // 上の端に、素焼きの筒が並ぶ
          float pots = band(y, vFacts.z - 0.5, vFacts.z + 1.0, wy);
          vec3 clay = mix(vec3(0.76, 0.50, 0.38), vec3(0.40, 0.36, 0.34), stripes((x + 0.3) / 0.45, 0.0, 0.34, wx / 0.45));
          stored = mix(stored * (1.0 + 0.10 * dirt.x), clay, pots);
        } else if (kind == ${GLASS}) {
          // 傾いたガラスの屋根。鉄の細い骨で支える
          float bars = max(stripes(x / 1.9, 0.0, 0.06, wx / 1.9), stripes(h / 1.6, 0.0, 0.07, wy / 1.6));
          stored = vec3(0.60, 0.63, 0.65);
          pane = vec3(1.0 - bars, 0.0, 0.42);
          mirror = 0.20;
        } else if (kind == ${TIMBER}) {
          stored *= 1.0 - 0.3 * stripes(x / 0.2, 0.0, 0.15, wx / 0.2);
        } else if (kind == ${DECK}) {
          // 高架の路面。x=横の位置, vFacts.x=道の種類, vAt の代わりに道のりは使えないので、線は途切れない
          float code = vFacts.x;
          float lanes = max(1.0, floor(span / 3.4 + 0.5));
          float q = (x - 0.5) / (span - 1.0) * lanes;
          float w = wx / (span - 1.0) * lanes;
          float run = vFacts.z;
          stored = code > 8.5 ? vec3(0.52, 0.49, 0.46) : code > 6.5 ? vec3(0.66, 0.65, 0.63) : vec3(0.44, 0.445, 0.455);
          stored *= 1.0 + 0.07 * noises(vAt.xz * 0.2).x + 0.05 * noises(vAt.xz * 1.3).x;
          if (code < 5.5) {
            float inner = lanes > 1.5 ? stripes(q, 0.0, 0.05, w) * step(0.5, q) * step(q, lanes - 0.5) : 0.0;
            float side = band(abs(x - span * 0.5), span * 0.5 - 0.9, span * 0.5 - 0.72, wx);
            stored = mix(stored, vec3(0.95), 0.75 * max(0.5 * inner, side));
          } else if (code > 8.5) {
            float rail = band(abs(abs(x - span * 0.5) - 0.62), -0.09, 0.09, wx);
            stored = mix(stored, vec3(0.66, 0.62, 0.60), 0.9 * rail);
          }
        } else if (kind == ${QUAY}) {
          float course = max(stripes(y / 0.55, 0.0, 0.07, wy / 0.55), 0.6 * stripes(x / 1.6 + 0.5 * mod(floor(y / 0.55), 2.0), 0.0, 0.03, wx / 1.6));
          stored *= (1.0 - 0.16 * course) * (1.0 + 0.14 * dirt.x);
          // 水ぎわは、ぬれて藻が付く
          stored = mix(stored, vec3(0.27, 0.30, 0.22), 0.8 * (1.0 - smoothstep(0.1, 0.9, h + 0.25 * dirt.y)));
        } else {
          stored *= 1.0 + 0.08 * dirt.x + 0.05 * dirt.y;
        }

        // 広告の画面。色の模様だけで、文字や絵は描かない
        float screen = 0.0;
        vec3 glow = vec3(0.0);
        float lure = kind <= ${STONE} && upright > 0.5 && span > 7.0 && h > 5.0 ? 1.0 - smoothstep(0.6 * uScreens.z, uScreens.z, length(vAt.xz - uScreens.xy)) : 0.0;
        if (lure > 0.0) {
          vec2 size = vec2(span / max(1.0, floor(span / 13.0 + 0.5)), 9.0);
          vec2 q = vec2(x, h - 5.0) / size, w = vec2(wx, wy) / size;
          vec2 at = floor(q);
          float n = hash(at + seed * 3.0), n2 = hash(at + seed * 5.0 + 9.0);
          float on = step(n, 0.62 * lure) * step((at.y + 1.0) * size.y + 5.0, min(tall - 1.0, 15.0 + 40.0 * r1));
          screen = on * stripes(q.x, 0.05, 0.95, w.x) * stripes(q.y, 0.05, 0.95, w.y);
          float swing = smoothstep(-0.5, 0.5, sin(6.283 * (n2 + 0.04 * uClock + (n2 - 0.5) * 1.4 * fract(q.x) + (n - 0.3) * fract(q.y))));
          vec3 c = mix(board(n2), board(fract(n2 * 5.0 + 0.3)), swing);
          c = mix(c, vec3(dot(c, vec3(0.333))), 0.18);
          glow = c * c * 0.62;
          pane.xy *= 1.0 - screen;
        }

        float facing = max(dot(N, uSun), 0.0);
        float sun = facing > 0.0 ? sunReaches(vAt.xz, y, N.xz, slack + (upright > 0.5 ? 0.0 : 0.9)) : 0.0;
        vec3 light = lit(0.45 * stored * stored, N, sun, open);
        if (pane.x + pane.y > 0.0) {
          vec3 room = lit(vec3(0.45 * pane.z * pane.z + 0.006), N, sun * 0.6, open);
          float grazing = pow(1.0 - max(dot(N, -dir), 0.0), 5.0);
          float shine = mirror + (1.0 - mirror) * grazing;
          vec3 H = normalize(uSun - dir);
          float glint = pow(max(dot(N, H), 0.0), 600.0) * 9.0 * sun;
          vec3 glass = mix(room, mirrored(dir, normalize(N + warp), vAt.xyz, vFacts.x, length(vRel), length(fwidth(dir)) * 0.7) * mix(tint, vec3(1.0), grazing), shine) + uSunlight * glint * shine;
          light = mix(light, glass, pane.x);
          light = mix(light, lit(${city === 'paris' ? 'vec3(0.40, 0.39, 0.37)' : city === 'newyork' ? 'vec3(0.20, 0.19, 0.18)' : 'vec3(0.24, 0.24, 0.24)'}, N, sun, open), pane.y);
        }
        light = mix(light, glow, screen);
        gl_FragColor = vec4(develop(throughAir(light, vRel)), 1.0);
      }
    `,
  });
}
