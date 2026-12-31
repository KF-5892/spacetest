import * as THREE from 'three';
import { HeightWindow } from '../heightwindow';
import { createNestedGrid, MORPH_GLSL } from '../nestedgrid';
import type { NestedGrid } from '../nestedgrid';
import type { ViewWedge } from '../scatter';
import { AIR_GLSL } from './air';
import { EDGE } from './relief';
import type { Relief } from './relief';

// ============================================================
// 実際の地形の地面。標高は、カメラのまわりを入れ子の格子で描き、写真は、中心ほど細かい数枚を重ねる
//  - 高く昇るほど、細かい段を描くのをやめる。やめる段は、先に1段粗い形へ寄せておくので、形は跳ばない
//  - 天体の丸みは、頂点を実際の球の上に置いて表す。地平線までの距離も、山の見え隠れも、本物と同じになる
//  - 写真の範囲の外は、宇宙から見た地図(mapped.ts)の色で描く
// ============================================================

const RINGS = 11;       // 同時に描く段の数の最大
const BLEND = 0.9;      // 正方形の端の、1つ外側の写真へ移し始める所

export interface GroundPlan {
  half: number;   // 1段あたりの半径(セル数)
  window: number; // 高さを持っておく格子点の数
  fine: number;   // 地面までの距離を、これで割った細かさの格子で描く
}

export type GroundLayer = 'photo' | 'height' | 'slope';
const LAYERS: readonly GroundLayer[] = ['photo', 'height', 'slope'];

export const STEEPEST = 45; // 傾斜の色の、いちばん濃い所(度)
export const SLOPE_COLORS = ['#f6efe0', '#edc9a2', '#d68a63', '#a34a3a', '#571826'] as const; // 0度から等しい間隔で
const SLOPE_UNIT = 0.25;    // 傾斜の画像の、1段階の大きさ(度)

const grids = new Map<number, NestedGrid>(); // 格子は、どの場所でも同じ物を使う

const vec3 = (color: string) => `vec3(${[1, 3, 5].map((at) => (parseInt(color.slice(at, at + 2), 16) / 255).toFixed(4)).join(', ')})`;

export interface GroundOptions {
  relief: Relief;
  photos: THREE.Texture[]; // 外側から順に
  plan: GroundPlan;
  cell: number;    // いちばん細かい段の格子間隔(m)
  far: number;     // 中心から、段を用意しておく距離(m)
  air: boolean;
  uniforms: Record<string, THREE.IUniform>; // 空と共有するもの
}

export interface Ground {
  mesh: THREE.Mesh;
  uniforms: Record<string, THREE.IUniform>;
  show(layer: GroundLayer): void;
  // near は地面までの距離、reach は見える果てまでの距離(どちらも m)
  follow(pos: THREE.Vector3, view: ViewWedge | null, near: number, reach: number): void;
  close(): void;
}

export function createGround({ relief, photos, plan, cell, far, air, uniforms: shared }: GroundOptions): Ground {
  const { half, window, fine: sharp } = plan;
  const count = photos.length;
  const levels = Math.max(4, Math.ceil(Math.log2(far / (half * cell))) + 1);
  const heights = new HeightWindow((x, z, spacing) => relief.at(x, z, spacing), cell, levels, window);
  const slopes: (THREE.Texture | null)[] = photos.map(() => null);
  const uniforms: Record<string, THREE.IUniform> = {
    ...shared,
    uHeights: { value: heights.texture },
    uPlacement: { value: heights.placement },
    uCell: { value: cell },
    uFirst: { value: 0 },
    uFade: { value: 0 },
    uPhotos: { value: photos },
    uSlopes: { value: photos },
    uHalf: { value: relief.levels.map((level) => level.half) },
    uLayer: { value: 0 },
    uRange: { value: new THREE.Vector3(0, 1, 100) }, // 標高の色の両端と、等高線の間隔(m)
  };
  const grid = grids.get(half) ?? createNestedGrid(RINGS, half);
  grids.set(half, grid);

  const inner = [...Array(count).keys()].reverse();
  // 内側の正方形から順に、入っている写真を探す。端では、1つ外側へなめらかに移す。いちばん外の正方形より外は、0
  const pick = (name: string, read: (i: number) => string) => /* glsl */ `
float ${name}(vec2 dx, vec2 dy) {
  float far = max(abs(vPlane.x), abs(vPlane.y));
${inner.map((i) => `  if (far < ${EDGE} * uHalf[${i}]) {
    float here = ${read(i)};${i > 0 ? `
    float share = smoothstep(${BLEND}, ${EDGE}, far / uHalf[${i}]);
    if (share > 0.0) here = mix(here, ${read(i - 1)}, share);` : ''}
    return here;
  }`).join('\n')}
  return 0.0;
}`;
  const read = (sheet: string, i: number) => `textureGrad(${sheet}[${i}], 0.5 + vPlane / (2.0 * uHalf[${i}]), dx / (2.0 * uHalf[${i}]), dy / (2.0 * uHalf[${i}])).r`;

  const material = new THREE.ShaderMaterial({
    defines: air ? { AIR: '' } : {},
    uniforms,
    vertexShader: /* glsl */ `
      uniform highp sampler2DArray uHeights;
      uniform vec4 uPlacement[${levels}];
      uniform float uCell, uFade, uRadius;
      uniform int uFirst;
      int level;
      float gridSpacing() { return uCell * float(1 << level); }
      vec2 gridOrigin() { return uPlacement[level].xy; }
      float gridHeight(ivec2 g) {
        // 輪のように使う配列なので、はみ出した番号は反対の端へ折り返す。余りを求める命令は遅いので使わない
        const int n = ${window};
        ivec2 i = g + ivec2(uPlacement[level].zw);
        i += n * (ivec2(lessThan(i, ivec2(0))) - ivec2(greaterThanEqual(i, ivec2(n))));
        return texelFetch(uHeights, ivec3(i, level), 0).r;
      }
      ${MORPH_GLSL}
      vec2 slopeOver(ivec2 g, int reach, float s) {
        ivec2 e = ivec2(reach, 0);
        return vec2(gridHeight(g + e.xy) - gridHeight(g - e.xy), gridHeight(g + e.yx) - gridHeight(g - e.yx)) / (2.0 * float(reach) * s);
      }
      // 平面での、カメラから見た位置と標高を、天体の丸みに沿った位置に直す(plane.ts の bend と同じ)
      vec3 bent(vec2 from, float h) {
        float a = length(from) / uRadius, s = sin(0.5 * a);
        float wide = (1.0 + h / uRadius) * (a > 1e-4 ? sin(a) / a : 1.0);
        return vec3(from.x * wide, h - cameraPosition.y - 2.0 * s * s * (uRadius + h), from.y * wide);
      }
      varying vec2 vPlane; // 平面での位置
      varying vec2 vFrom;  // 同じく、カメラから見た位置
      varying vec3 vRay;   // 描く位置。カメラから見たもの
      varying vec2 vSlope;
      varying float vHeight;
      void main() {
        level = int(position.y) + uFirst;
        float s = gridSpacing();
        ivec2 g = ivec2(position.xz);
        vFrom = gridOrigin() + position.xz * s;
        float morph = morphAmount(vFrom, s * ${half.toFixed(1)});
        if (position.y < 0.5) morph = max(morph, uFade);
        vHeight = morphedHeight(g, morph);
        vSlope = slopeOver(g, 1, s);
        if (morph > 0.0) vSlope = mix(vSlope, slopeOver(g, 2, s), morph);
        vPlane = cameraPosition.xz + vFrom;
        vRay = bent(vFrom, vHeight);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRay, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uPhotos[${count}];
      uniform sampler2D uSlopes[${count}];
      uniform float uHalf[${count}];
      uniform sampler2D uTint, uWorld, uRamp;
      uniform vec4 uCentre;  // 中心の緯度の正弦と余弦、経度(ラジアン)。w は、写真に色合いの画像があるか
      uniform vec3 uTone;    // 写真のいちばん明るい所の明るさ。色も付ける
      uniform vec3 uRange, uSun;
      uniform float uBright, uRadius, uGrid, uVeil;
      uniform vec4 uLines;   // 経緯線。カメラの所の緯度と経度(間隔を1とする)、間隔(ラジアン)、極の近くの式を使うか
      uniform vec3 uLat[2], uLon[2]; // カメラの近くでの、緯度と経度の変わり方。1次と2次の係数
      uniform vec4 uPole;    // 極の、平面での位置。z は、南極なら1、北極なら-1。w は、データの中心の経度(ラジアン)
      uniform int uLayer;
      varying vec2 vPlane;
      varying vec2 vFrom;
      varying vec3 vRay;
      varying vec2 vSlope;
      varying float vHeight;
      ${AIR_GLSL}

      vec2 degreesAt(vec2 p) { // 緯度と経度(ラジアン)
        float far = length(p), c = far / uRadius;
        float share = far > 0.0 ? sin(c) / far : 0.0;
        float east = p.x * share, north = -p.y * share, up = cos(c);
        return vec2(asin(clamp(up * uCentre.x + north * uCentre.y, -1.0, 1.0)), uCentre.z + atan(east, up * uCentre.y - north * uCentre.x));
      }

      // 宇宙から見た地図の明るさ。いちばん外の正方形より外で使う
      vec3 world(float foot) {
        vec2 at = degreesAt(vPlane);
        float lod = log2(max(foot * float(textureSize(uWorld, 0).y) / (3.14159265 * uRadius), 1.0));
        vec3 map = textureLod(uWorld, vec2(at.y / 6.2831853 + 0.5, 0.5 - at.x / 3.14159265), lod).rgb;
        float hill = -dot(vSlope, normalize(uSun.xz));
        return pow(map, vec3(2.2)) * clamp(1.0 + 2.2 * hill, 0.4, 1.6);
      }

      ${pick('photoAt', (i) => read('uPhotos', i))}
      ${pick('slopeAt', (i) => read('uSlopes', i))}

      // 色合い。外側から順に縦に並べた、64画素ずつの小さな画像
      vec3 tintAt() {
        float far = max(abs(vPlane.x), abs(vPlane.y));
        int i = 0;
        ${inner.slice(0, -1).map((i) => `if (far < ${BLEND} * uHalf[${i}]) i = ${i};`).reverse().join('\n        ')}
        float wide = i == 0 ? uHalf[0] : ${inner.slice(0, -1).map((i) => `i == ${i} ? uHalf[${i}] : `).join('')}1.0;
        vec2 at = clamp(0.5 + vPlane / (2.0 * wide), 0.5 / 64.0, 63.5 / 64.0);
        return textureLod(uTint, vec2(at.x, (float(i) + at.y) / ${count.toFixed(1)}), 0.0).rgb * 3.0;
      }

      float line(float value, float width) { // value が整数になる所に引く線。細かすぎる所では消す
        float px = fwidth(value);
        return (1.0 - smoothstep(width - 0.5, width + 0.5, abs(fract(value + 0.5) - 0.5) / max(px, 1e-6))) * clamp(0.16 / px - 0.6, 0.0, 1.0);
      }

      // 経緯線。カメラの近くは、カメラからの差で求める(単精度のまま緯度と経度を計算すると、線が震える)
      float graticule() {
        vec2 value;
        if (uLines.w > 0.5) {
          vec2 p = vPlane - uPole.xy;
          value = vec2(length(p) / uRadius, atan(p.x, -p.y * uPole.z) + uPole.w) / uLines.z;
          value.y *= uLines.z / 0.17453293; // 経線は、10度ごと
        } else {
          vec3 second = vec3(vFrom.x * vFrom.x, vFrom.x * vFrom.y, vFrom.y * vFrom.y);
          vec2 near = uLines.xy + vec2(dot(uLat[0].xy, vFrom) + dot(uLat[1], second), dot(uLon[0].xy, vFrom) + dot(uLon[1], second));
          value = mix(near, degreesAt(vPlane) / uLines.z, step(0.008 * uRadius, length(vFrom)));
        }
        return max(line(value.x, 0.55), line(value.y, 0.55));
      }

      vec3 slopeColor(float steep) {
        float t = clamp(steep / ${STEEPEST.toFixed(1)}, 0.0, 1.0) * ${(SLOPE_COLORS.length - 1).toFixed(1)};
        vec3 color = ${vec3(SLOPE_COLORS[0])};
        ${SLOPE_COLORS.slice(1).map((color, i) => `color = mix(color, ${vec3(color)}, clamp(t - ${i.toFixed(1)}, 0.0, 1.0));`).join('\n        ')}
        return color;
      }

      void main() {
        vec2 dx = dFdx(vPlane), dy = dFdy(vPlane);
        vec3 color;
        float hill = -dot(vSlope, normalize(uSun.xz));
        float beyond = smoothstep(${BLEND}, ${EDGE}, max(abs(vPlane.x), abs(vPlane.y)) / uHalf[0]); // いちばん外の正方形の、端より外か
        if (uLayer == 2) {
          color = mix(slopeColor(slopeAt(dx, dy) * ${(255 * SLOPE_UNIT).toFixed(2)}), vec3(0.4) * clamp(1.0 + 1.1 * hill, 0.5, 1.3), beyond); // データのない所は灰色
        } else if (uLayer == 1) {
          color = texture2D(uRamp, vec2((vHeight - uRange.x) / (uRange.y - uRange.x), 0.5)).rgb * clamp(0.94 + 1.1 * hill, 0.4, 1.25);
          float px = fwidth(vHeight);
          color = mix(color, vec3(0.07, 0.05, 0.05), 0.3 * line(vHeight / uRange.z, 0.45) + 0.3 * line(vHeight / (5.0 * uRange.z), 0.7));
        } else {
          vec3 light = vec3(0.0);
          if (beyond < 1.0) {
            float v = photoAt(dx, dy);
            light = pow(v, 2.2) * uTone;
            if (uCentre.w > 0.5) light *= tintAt();
          }
          if (beyond > 0.0) light = mix(light, world(sqrt(length(dx) * length(dy))) * uTone / max(max(uTone.r, uTone.g), uTone.b), beyond);
          light *= 1.8 * uBright; // 宇宙から見た地図の、全面を照らす表示と同じ明るさ(mapped.ts)
        #ifdef AIR
          vec3 way = normalize(vRay);
          float clear = exp(-uVeil * airBetween(cameraPosition.y, vHeight, length(vRay)));
          light = light * clear + hazeToward(way) * (1.0 - clear);
        #endif
          color = pow(1.0 - exp(-light), vec3(1.0 / 2.2));
        }
        if (uGrid > 0.0) color = mix(color, uLayer == 0 ? vec3(0.75, 0.92, 1.0) : vec3(0.05, 0.12, 0.2), 0.45 * uGrid * graticule());
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(grid.geometry, [material]);
  mesh.frustumCulled = false; // 頂点はシェーダで動かすので、元の位置による判定は使えない
  let layer: GroundLayer = 'photo';

  // 傾斜の画像。使うときに、1コマに1枚ずつ作る
  const paintSlope = () => {
    const i = slopes.lastIndexOf(null);
    if (i < 0) return;
    const { n } = relief.levels[i];
    const texture = new THREE.DataTexture(relief.slopes(i, SLOPE_UNIT), n, n, THREE.RedFormat, THREE.UnsignedByteType);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    slopes[i] = texture;
    if (i === 0) uniforms.uSlopes.value = slopes;
  };

  return {
    mesh,
    uniforms,
    show(next) {
      layer = next;
    },
    follow(pos, view, near, reach) {
      if (layer === 'slope') paintSlope();
      const drawn = layer === 'slope' && slopes.includes(null) ? 'photo' : layer;
      uniforms.uLayer.value = LAYERS.indexOf(drawn);
      const fine = Math.max(0, Math.log2(Math.max(near, 1) / (sharp * cell)));
      const first = Math.min(levels - 4, Math.floor(fine));
      uniforms.uFirst.value = first;
      uniforms.uFade.value = first === Math.floor(fine) ? THREE.MathUtils.smoothstep(fine - first, 0.5, 0.95) : 0;
      heights.follow(pos.x, pos.z, first);
      const rings = Math.ceil(Math.log2(reach / (half * cell * 2 ** first))) + 1;
      if (view) grid.aim(view, false, THREE.MathUtils.clamp(rings, 2, Math.min(RINGS, levels - first)));
    },
    close() {
      heights.texture.dispose();
      for (const slope of slopes) slope?.dispose();
      material.dispose();
    },
  };
}
