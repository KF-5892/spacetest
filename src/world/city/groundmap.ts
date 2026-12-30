import * as THREE from 'three';
import { BAKED_NOISE_GLSL } from '../noise';
import { paintsGlsl } from './paints';
import type { CityName } from './palette';
import { CONCRETE, DECK, GRAIN, PLAIN, RAILS } from './solid';
import { MAPPED } from './tile';

// ============================================================
// 街の地面の絵。カメラのまわりを真上から見た絵を、細かさの違う数枚に描いておき、地面と建物の描画から読む
//  - 色の絵: 公園・水面・歩道・道路・白線。不透明度の所には、水面かどうかを入れる
//  - 影の絵: 赤=この高さより下は日陰、緑=壁の近さ(空が見えにくく、暗くなる)
// 1枚の絵は、カメラが動いても中身を動かさない。端からはみ出た分を反対側へ書き足していく(絵は縦横に繰り返す)ので、
// 1回に描くのは、新しく見えてきた細い帯だけで済む
// ============================================================

const STEPS = 16; // カメラが、絵の幅の 1/STEPS 動くごとに書き足す
const TEXEL = [0.2, 0.62, 1.9, 5.8]; // 大きな画面での、1画素の幅(m)

export interface Rect { x0: number; z0: number; x1: number; z1: number }

export interface Painting { // 絵に描く物。範囲 rect にかかる物だけを visible にしてから描く
  colours: THREE.Scene;
  shades: THREE.Scene;
  choose(rect: Rect, level: number): void;
}

interface Level {
  span: number;
  step: number;
  ci: number; // 中心の位置(step 単位)
  cj: number;
}

export interface GroundMap {
  uniforms: Record<string, THREE.IUniform>;
  frame: Record<string, THREE.IUniform>; // 絵に描く側のシェーダが使う値
  // 絵をカメラに合わせる。all なら、すべての絵を一度に描く
  follow(camera: THREE.Vector3, all: boolean): void;
  // この範囲を描き直す
  spoil(rect: Rect): void;
  readonly settled: boolean;
  dispose(): void;
}

// 絵を読む側。先に AIR_GLSL などと並べておく
export function groundMapGlsl(levels: number, size: number, fine: boolean): string {
  return /* glsl */ `
uniform highp sampler2DArray uPaint;
uniform highp sampler2DArray uShade;
uniform vec4 uReach[${levels}]; // xy=中心, z=中心から端まで, w=1画素の幅

// 地点 p を読むのに使う絵。px は、画面の1画素に映る地面の幅。どの絵にも入らなければ ${levels}
int sheetFor(vec2 p, float px) {
  for (int i = 0; i < ${levels}; i++) {
    vec2 q = abs(p - uReach[i].xy);
    if (max(q.x, q.y) < uReach[i].z && (px < 1.6 * uReach[i].w || i == ${levels - 1})) return i;
  }
  return ${levels};
}
// 絵の端で、次の粗い絵へなめらかに移る割合
float leaving(vec2 p, int i) {
  vec2 q = abs(p - uReach[i].xy);
  return smoothstep(0.80, 0.98, max(q.x, q.y) / uReach[i].z);
}
vec4 sheet(vec2 p, int i) { return textureLod(uPaint, vec3(p / (uReach[i].w * ${size.toFixed(1)}), float(i)), 0.0); }

// 地点 p、高さ y の面に、日が当たる割合。away は、その面から外へ向かう水平の向き
float sunReaches(vec2 p, float y, vec2 away, float slack) {
  int i = sheetFor(p, 0.0);
  if (i == ${levels}) return 1.0;
  float w = uReach[i].w;
  p += away * (0.25 + 1.3 * w);
  float edge = y + slack + 0.8 * w;
  float soft = 0.35 + 0.6 * w;
  vec2 t = p / w - 0.5;
  ivec2 at = ivec2(floor(t));
  vec2 f = t - vec2(at);
  #define TOP(o) smoothstep(0.0, soft, edge - texelFetch(uShade, ivec3((at + o) & ${size - 1}, i), 0).r)
  ${fine ? `return mix(mix(TOP(ivec2(0, 0)), TOP(ivec2(1, 0)), f.x), mix(TOP(ivec2(0, 1)), TOP(ivec2(1, 1)), f.x), f.y);`
    : `return TOP(ivec2(step(0.5, f)));`}
}
float nearWall(vec2 p) {
  int i = sheetFor(p, 0.0);
  if (i == ${levels}) return 0.0;
  return textureLod(uShade, vec3(p / (uReach[i].w * ${size.toFixed(1)}), float(i)), 0.0).g;
}
`;
}

export function createGroundMap(renderer: THREE.WebGLRenderer, painting: Painting, size: number, levels: number): GroundMap {
  const scale = 2048 / size;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const plan: Level[] = Array.from({ length: levels }, (_, i) => {
    const span = TEXEL[i] * scale * size;
    return { span, step: span / STEPS, ci: NaN, cj: NaN };
  });
  const options = { depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping };
  const paint = new THREE.WebGLArrayRenderTarget(size, size, levels, options);
  const shade = new THREE.WebGLArrayRenderTarget(size, size, levels, { ...options, format: THREE.RGFormat, type: THREE.HalfFloatType });
  const reach = plan.map(() => new THREE.Vector4());
  const frame = {
    uFrame: { value: new THREE.Vector4() }, // 世界の座標から、描く範囲への換算。xy=倍率, zw=ずらし
    uTexel: { value: 1 },
  };
  const camera = new THREE.Camera(); // 位置はシェーダで決めるので、形だけのもの
  const dirty: Rect[][] = plan.map(() => []);
  const old = { clear: new THREE.Color(), alpha: 1 };

  // 範囲 rect を、絵の繰り返しの境目で分けて描く
  const draw = (index: number, rect: Rect) => {
    const { span } = plan[index];
    const texel = span / size;
    frame.uTexel.value = texel;
    for (let j = Math.floor(rect.z0 / span + 1e-6); j * span < rect.z1 - 1e-3; j++) {
      for (let i = Math.floor(rect.x0 / span + 1e-6); i * span < rect.x1 - 1e-3; i++) {
        const [x0, x1] = [Math.max(rect.x0, i * span), Math.min(rect.x1, (i + 1) * span)];
        const [z0, z1] = [Math.max(rect.z0, j * span), Math.min(rect.z1, (j + 1) * span)];
        const [left, right] = [Math.round((x0 - i * span) / texel), Math.round((x1 - i * span) / texel)];
        const [bottom, top] = [Math.round((z0 - j * span) / texel), Math.round((z1 - j * span) / texel)];
        if (right <= left || top <= bottom) continue;
        const [w, h] = [right - left, top - bottom];
        frame.uFrame.value.set(2 / (w * texel), 2 / (h * texel), -(i * span + left * texel) * 2 / (w * texel) - 1, -(j * span + bottom * texel) * 2 / (h * texel) - 1);
        painting.choose({ x0, z0, x1, z1 }, index);
        for (const [target, scene, low] of [[paint, painting.colours, 0], [shade, painting.shades, -1000]] as [THREE.WebGLArrayRenderTarget, THREE.Scene, number][]) {
          target.viewport.set(left, bottom, w, h);
          target.scissor.set(left, bottom, w, h);
          target.scissorTest = true;
          renderer.setRenderTarget(target, index);
          if (low) gl.clearBufferfv(gl.COLOR, 0, [low, 0, 0, 0]);
          renderer.render(scene, camera);
        }
      }
    }
  };

  const rectOf = ({ span, step }: Level, ci: number, cj: number): Rect => ({ x0: ci * step - span / 2, z0: cj * step - span / 2, x1: ci * step + span / 2, z1: cj * step + span / 2 });
  const publish = (index: number) => {
    const { step, span, ci, cj } = plan[index];
    reach[index].set(ci * step, cj * step, span / 2 - span / size, span / size);
  };

  // 絵 index の中心を (ci, cj) へ移し、新しく入った帯を描く
  const move = (index: number, ci: number, cj: number) => {
    const level = plan[index];
    const [di, dj] = [ci - level.ci, cj - level.cj];
    const { x0, z0, x1, z1 } = rectOf(level, ci, cj);
    level.ci = ci;
    level.cj = cj;
    if (!(Math.abs(di) < STEPS && Math.abs(dj) < STEPS)) {
      dirty[index].length = 0;
      draw(index, { x0, z0, x1, z1 });
    } else {
      const wide = Math.abs(di) * level.step;
      const deep = Math.abs(dj) * level.step;
      if (di) draw(index, di > 0 ? { x0: x1 - wide, z0, x1, z1 } : { x0, z0, x1: x0 + wide, z1 });
      const [a, b] = di > 0 ? [x0, x1 - wide] : [x0 + wide, x1];
      if (dj) draw(index, dj > 0 ? { x0: a, z0: z1 - deep, x1: b, z1 } : { x0: a, z0, x1: b, z1: z0 + deep });
    }
    publish(index);
  };

  // 描き直しの待ちから1つ片付ける。何もなければ false
  const mend = (index: number): boolean => {
    const level = plan[index];
    for (let rect = dirty[index].pop(); rect; rect = dirty[index].pop()) {
      const all = rectOf(level, level.ci, level.cj);
      const texel = level.span / size;
      const snap = (v: number, up: boolean) => (up ? Math.ceil(v / texel) : Math.floor(v / texel)) * texel;
      const part = { x0: Math.max(all.x0, snap(rect.x0, false)), z0: Math.max(all.z0, snap(rect.z0, false)), x1: Math.min(all.x1, snap(rect.x1, true)), z1: Math.min(all.z1, snap(rect.z1, true)) };
      if (part.x0 >= part.x1 || part.z0 >= part.z1) continue;
      draw(index, part);
      return true;
    }
    return false;
  };

  return {
    uniforms: { uPaint: { value: paint.texture }, uShade: { value: shade.texture }, uReach: { value: reach } },
    frame,
    follow({ x, z }, all) {
      const before = renderer.getRenderTarget();
      renderer.getClearColor(old.clear);
      old.alpha = renderer.getClearAlpha();
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      let done = 0;
      for (let index = 0; index < levels; index++) {
        const { step, ci, cj } = plan[index];
        const [i, j] = [Math.round(x / step), Math.round(z / step)];
        if (i !== ci || j !== cj) {
          move(index, i, j);
          done++;
        } else if (mend(index)) done++;
        if (all) while (mend(index));
        else if (done) break;
      }
      renderer.autoClear = auto;
      renderer.setRenderTarget(before);
    },
    spoil(rect) {
      for (const list of dirty) list.push(rect);
    },
    get settled() {
      return dirty.every((list) => list.length === 0);
    },
    dispose() {
      paint.dispose();
      shade.dispose();
    },
  };
}

// ---- 絵に描く側のシェーダ --------------------------------------------------

const PLACE_GLSL = /* glsl */ `
uniform vec4 uFrame;
varying vec2 vAt; // 世界の座標
vec4 onSheet(vec2 at) {
  vAt = at;
  return vec4(at * uFrame.xy + uFrame.zw, 0.0, 1.0);
}
`;

const flat = (options: THREE.ShaderMaterialParameters): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, side: THREE.DoubleSide, ...options });

// 色を混ぜても、不透明度の所の値(水面の印)は変えない
const KEEP = {
  transparent: true,
  blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
} as const;
// 塗った所を、水面ではないことにする
const COVER = { ...KEEP, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor } as const;

export interface PaintMaterials {
  base: THREE.ShaderMaterial; // 衛星写真だけの地面
  tile: THREE.ShaderMaterial; // 道や建物のある区画の、いちばん下の地面
  plot: THREE.ShaderMaterial;
  pool: THREE.ShaderMaterial;
  pier: THREE.ShaderMaterial;
  walk: THREE.ShaderMaterial;
  road: THREE.ShaderMaterial;
  mark: THREE.ShaderMaterial;
  shade: THREE.ShaderMaterial; // ここから下は、影の絵
  tree: THREE.ShaderMaterial;
}

export function createPaintMaterials(frame: Record<string, THREE.IUniform>, uniforms: Record<string, THREE.IUniform>, pictureGlsl: string, city: CityName): PaintMaterials {
  const shared = { ...uniforms, ...frame };
  const PAINTS = `float band(float x, float a, float b) { return clamp((min(x + 0.5 * uTexel, b) - max(x - 0.5 * uTexel, a)) / uTexel, 0.0, 1.0); }\n${paintsGlsl(city)}`;
  const area = /* glsl */ `
    ${PLACE_GLSL}
    flat varying float vKind;
    void main() {
      vKind = position.z;
      gl_Position = onSheet(position.xy * ${GRAIN} + modelMatrix[3].xz);
    }
  `;
  // 線分を、丸い端を付けた帯に広げる
  const strip = (grow: string) => /* glsl */ `
    ${PLACE_GLSL}
    attribute vec4 ends;
    attribute vec4 facts;
    uniform float uTexel;
    varying vec4 vLine; // 線分に沿った位置, 横のずれ, 長さ, 幅の半分
    flat varying vec4 vFacts; // 種類, 端の印, 始点までの道のり, 全長
    void main() {
      vec2 a = ends.xy * ${GRAIN}, b = ends.zw * ${GRAIN};
      float code = mod(facts.y, 32.0);
      float half_ = facts.x * ${GRAIN / 2} + (${grow});
      vec2 u = b - a;
      float d = max(length(u), 0.01);
      u /= d;
      float s = mix(-half_ - uTexel, d + half_ + uTexel, position.x);
      float c = (half_ + uTexel) * position.y;
      vLine = vec4(s, c, d, half_);
      vFacts = vec4(code, floor(facts.y / 32.0), facts.z * 0.1, facts.w * 0.1);
      gl_Position = onSheet(a + u * s + vec2(-u.y, u.x) * c + modelMatrix[3].xz);
    }
  `;
  const stripHead = /* glsl */ `
    varying vec2 vAt;
    varying vec4 vLine;
    flat varying vec4 vFacts;
    uniform float uTexel;
    ${BAKED_NOISE_GLSL}
    // 帯の内側なら1。端は丸い
    float inside() {
      float past = max(max(-vLine.x, vLine.x - vLine.z), 0.0);
      return clamp((vLine.w - length(vec2(past, vLine.y))) / uTexel + 0.5, 0.0, 1.0);
    }
  `;
  return {
    base: flat({
      uniforms: shared,
      vertexShader: `${PLACE_GLSL}
        void main() { vAt = (position.xy - uFrame.zw) / uFrame.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        varying vec2 vAt;
        uniform float uTexel;
        ${BAKED_NOISE_GLSL}
        ${pictureGlsl}
        void main() {
          vec4 seen = pictureAt(vAt, uTexel);
          gl_FragColor = vec4(seen.rgb, 0.6 * step(seen.a, 0.5));
        }
      `,
    }),
    tile: flat({
      uniforms: shared,
      vertexShader: `${PLACE_GLSL} void main() { gl_Position = onSheet(position.xy + modelMatrix[3].xz); }`,
      fragmentShader: /* glsl */ `
        varying vec2 vAt;
        uniform float uTexel;
        ${BAKED_NOISE_GLSL}
        ${pictureGlsl}
        ${PAINTS}
        void main() {
          vec4 seen = pictureAt(vAt, uTexel);
          bool mapped = max(abs(vAt.x), abs(vAt.y)) < ${MAPPED.toFixed(1)}; // 地図のデータがあれば、水面はその形で塗る
          gl_FragColor = vec4(roughGround(seen.rgb, coverAt(vAt), vAt), mapped ? 0.0 : 0.6 * step(seen.a, 0.5));
        }
      `,
    }),
    plot: flat({ uniforms: shared, vertexShader: area, fragmentShader: `varying vec2 vAt; flat varying float vKind; uniform float uTexel; ${BAKED_NOISE_GLSL} ${PAINTS} void main() { gl_FragColor = plotColour(int(vKind + 0.5), vAt); }`, ...KEEP }),
    pool: flat({ uniforms: shared, vertexShader: area, fragmentShader: `void main() { gl_FragColor = vec4(0.16, 0.24, 0.28, 1.0); }` }),
    pier: flat({ uniforms: shared, vertexShader: area, fragmentShader: `varying vec2 vAt; flat varying float vKind; uniform float uTexel; ${BAKED_NOISE_GLSL} ${PAINTS} void main() { gl_FragColor = vec4(plotColour(int(vKind + 0.5), vAt).rgb, 1.0); }`, ...COVER }),
    walk: flat({
      uniforms: shared,
      vertexShader: strip(`code < 6.5 && code > 0.5 ? ${city === 'tokyo' ? '(code < 4.5 ? 3.2 : 0.7)' : city === 'newyork' ? '(code < 5.5 ? 4.2 : 0.6)' : '(code < 4.5 ? 3.6 : 1.9)'} : 0.3`),
      fragmentShader: `${stripHead} ${PAINTS} void main() { gl_FragColor = vec4(walkColour(int(vFacts.x + 0.5), vAt), inside() * (vFacts.x > 8.5 || vFacts.x < 0.5 ? 0.0 : 1.0)); }`,
      ...COVER,
    }),
    road: flat({ uniforms: shared, vertexShader: strip('0.0'), fragmentShader: `${stripHead} ${PAINTS} void main() { gl_FragColor = vec4(roadColour(int(vFacts.x + 0.5), vAt, vLine), inside() * step(vFacts.x, 10.5)); }`, ...COVER }),
    mark: flat({ uniforms: shared, vertexShader: strip('0.0'), fragmentShader: `${stripHead} ${PAINTS} void main() { gl_FragColor = markColour(int(vFacts.x + 0.5), int(vFacts.y + 0.5), vLine, vFacts.zw); }`, ...KEEP }),
    // 建物の形をそのまま使い、同じ形を3通りに描く: 0=屋根, 1=壁を日陰の向きへ倒した影, 2=壁の足もとの暗がり
    shade: flat({
      uniforms: shared,
      vertexShader: /* glsl */ `
        uniform vec4 uFrame;
        uniform vec4 uShadow; // xy=影の延びる向き, z=高さ1mあたりの影の長さ
        attribute vec4 place;
        attribute vec4 wall;
        attribute vec4 paint;
        varying vec2 vShade;
        varying float vShown;
        void main() {
          vec3 p = place.xyz * ${GRAIN};
          float base = wall.x * ${GRAIN}, top = wall.z * ${GRAIN};
          int kind = int(mod(wall.w, 32.0) + 0.5);
          bool bridge = kind == ${CONCRETE};
          bool upright = wall.y > 0.5 && (kind < 10 || bridge);
          bool aloft = kind == ${PLAIN} || (bridge && (upright ? top : p.y) > base + 13.0); // 高い橋や塔。真下は暗くならない
          bool foot = p.y < top - 0.1;
          bool shown = true;
          vShade = vec2(p.y, 0.0);
          if (gl_InstanceID == 0) shown = !aloft && kind != ${DECK} && kind != ${RAILS};
          else if (gl_InstanceID == 1) {
            if (aloft || (bridge && !upright)) {
              // 地面へ、日の光の向きにそのまま映す
              p.xz += uShadow.xy * uShadow.z * max(p.y - base, 0.0);
              vShade.x = base + 0.6;
            } else if (upright) {
              float drop = foot ? top - base + 2.5 : 0.0;
              p.xz += uShadow.xy * uShadow.z * drop;
              vShade.x = top - drop;
            } else shown = false;
          } else {
            float a = paint.a * ${((255 / 256) * 2 * Math.PI).toFixed(6)};
            if (foot) p.xz += vec2(cos(a), sin(a)) * clamp(0.55 * (top - base), 1.0, 6.5);
            vShade = vec2(-1000.0, foot ? 0.0 : 1.0);
            shown = upright && !bridge;
          }
          vec2 at = (p.xz + modelMatrix[3].xz) * uFrame.xy + uFrame.zw;
          gl_Position = shown ? vec4(at, 0.0, 1.0) : vec4(2.0, 2.0, 0.0, 1.0);
          vShown = float(shown); // 描く頂点と描かない頂点が混じった三角形は、画面の外へ細長く伸びるので、まるごと捨てる
        }
      `,
      fragmentShader: `varying vec2 vShade; varying float vShown; void main() { if (vShown < 0.999) discard; gl_FragColor = vec4(vShade, 0.0, 1.0); }`,
      transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    }),
    // 木の影。樹冠を球とみなして、日の光の向きに映す
    tree: flat({
      uniforms: shared,
      vertexShader: /* glsl */ `
        uniform vec4 uFrame;
        uniform vec4 uShadow;
        attribute vec4 tree;
        varying vec4 vCrown; // 影の延びる向きの位置, 横のずれ, 樹冠の半径, 樹冠の中心の高さ
        flat varying float vRoot;
        void main() {
          float size = mod(tree.w, 2048.0) * 0.01;
          float r = 0.37 * size, up = 0.60 * size;
          float s = mix(-r, up * uShadow.z + 1.8 * r * sqrt(1.0 + uShadow.z * uShadow.z), position.x);
          float c = r * position.y;
          vCrown = vec4(s, c, r, up);
          vRoot = tree.y * ${GRAIN};
          vec2 at = tree.xz * ${GRAIN} + modelMatrix[3].xz + uShadow.xy * s + vec2(-uShadow.y, uShadow.x) * c;
          gl_Position = vec4(at * uFrame.xy + uFrame.zw, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec4 uShadow;
        varying vec4 vCrown;
        flat varying float vRoot;
        void main() {
          float in_ = vCrown.z * vCrown.z - vCrown.y * vCrown.y;
          if (in_ < 0.0) discard;
          float middle = vCrown.w - vCrown.x / uShadow.z;
          float reach = sqrt(in_ * (1.0 + 1.0 / (uShadow.z * uShadow.z)));
          if (middle - reach > 0.6 || middle + reach < 0.2) discard;
          gl_FragColor = vec4(vRoot + middle + reach, 0.45, 0.0, 1.0);
        }
      `,
      transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    }),
  };
}
