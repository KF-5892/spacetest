import * as THREE from 'three';
import { createNestedGrid } from '../nestedgrid';
import type { NestedGrid } from '../nestedgrid';
import type { ViewWedge } from '../scatter';
import { FLOW_SLOPE, PUFF_SLOPE, TILE } from './cloudtile';
import type { CloudTiles } from './cloudtile';
import { HAZE_GLSL, MILK_GLSL } from './haze';

// ============================================================
// 雲の層1枚。上から見下ろす面と、下から見上げる面を、カメラのまわりの入れ子の格子で描く
//  - 高さと切れ目は、端のつながる2枚の模様を、大きさの違う4つに重ねて決める。遠くほど、ならした模様を読む
//  - 同じ式を機体の側でも計算して(at)、雲に入ったかどうかと、飛ぶ速さを決める
// ============================================================

const RINGS = 11;
const OCTAVES = 4;
const RIM = [0.86, 1.14] as const;   // 切れ目の楕円のふち。この間で、中の雲から外の雲へ移る
const BANK = [0.98, 1.55] as const;  // 雲の厚さは、ふちから離れるにつれて増す
const { clamp, degToRad, euclideanModulo, smoothstep } = THREE.MathUtils;

type Pair = readonly [inside: number, outside: number]; // 切れ目の楕円の、中と外
type Scales = readonly [huge: number, large: number, lumps: number, small: number];

export interface DeckSpec {
  name: string;
  bars: readonly [top: number, base: number]; // 雲の上の面と下の面の気圧(hPa)
  cover: Pair;      // 空をおおう割合。1.5 なら、すき間がない
  thick: Pair;      // 真上から見た、光学的な厚さ
  tall: Pair;       // 雲の上下の厚みと凹凸を、何倍にするか
  soft: number;     // 切れ目のふちの、ぼけ方
  relief: Scales;   // 模様ごとの、高さの幅(m)
  scale: Scales;    // 模様の1周期の長さ(km)
  stretch: number;  // 大きな模様を、東西にどれだけ引き伸ばすか
  paint: readonly [red: number, green: number, blue: number, share: number]; // 雲の色と、惑星の地図の色の代わりに使う割合
  low: THREE.Vector3Tuple;  // くぼんだ所と、盛り上がった所の色。雲の色に掛ける
  high: THREE.Vector3Tuple;
}

export interface DeckPlan {
  half: number;    // 格子の1段あたりの半径(セル数)
  fine: number;    // 雲までの距離を、これで割った細かさの格子で描く
  cell: number;    // いちばん細かい格子の間隔(m)
  shadows: number; // 盛り上がりの影を、何か所で調べるか
}

// 切れ目の楕円。中心の位置と、東西・南北の半径(m)
export interface Opening {
  at: { x: number; z: number };
  reach: readonly [east: number, south: number];
}

// 層に当たる光。日ざしと、まわりから来る光と、下の面へ抜けてくる光。tint は、上の層を抜けて付いた色
export interface DeckLight {
  sun: number;
  sky: number;
  passed: number;
  tint: THREE.Vector3;
}

const grids = new Map<number, NestedGrid>();

const PATTERN_GLSL = /* glsl */ `
uniform vec4 uTurn[${OCTAVES}]; // カメラから見た位置を、模様の座標へ直す。xy が横、zw が縦
uniform vec2 uAt[${OCTAVES}];   // カメラの真下が、模様のどこに当たるか
uniform vec4 uRelief;
uniform vec4 uShelf; // 雲の上の面と下の面の高さ。z は、下の面の凹凸、w は、大きな模様の細かさ(1周期の逆数)
uniform vec4 uCover; // 空をおおう割合と、光学的な厚さ。それぞれ、切れ目の中と外
uniform vec2 uTall;  // 上下の厚みと凹凸の倍率。同じく
uniform float uSoft;
uniform vec4 uGap;   // 切れ目の楕円。カメラから見た中心と、半径の逆数

vec2 tileAt(vec4 turn, vec2 at, vec2 p) { return at + vec2(dot(turn.xy, p), dot(turn.zw, p)); }
vec2 leanOf(int k, vec4 tile, float steep) { vec2 s = (tile.gb * 2.0 - 1.0) * steep; return uTurn[k].xy * s.x + uTurn[k].zw * s.y; }

// much は雲の濃さ(0で切れ目、1で厚い雲)、thick は光学的な厚さ、tall は上下の厚みの倍率、edge は、模様の傾きに掛けて、濃さの傾きにする値
struct Body { float much; float thick; float tall; float edge; };

// foot は、1画素や1マスの広さの、模様の1周期に対する割合。細かい切れ目が見えない遠くでは、ならした濃さにする
Body bodyOf(vec4 a, vec4 b, vec4 cover, float soft, float off, float foot) {
  float m = 0.5 * (a.r + b.r);
  bool under = m < 0.5;
  float level = under ? 2.0 * m * m : 1.0 - 2.0 * (1.0 - m) * (1.0 - m); // 0〜1に、均等に散らばるように直す
  off += 0.35 * (b.a - 0.5);
  float far = smoothstep(${RIM[0]}, ${RIM[1]}, off), deep = smoothstep(${BANK[0]}, ${BANK[1]}, off);
  float blur = soft + 0.45 * smoothstep(0.02, 0.6, foot);
  float x = clamp((level - 1.0 + mix(cover.x, cover.y, far) + blur) / (2.0 * blur), 0.0, 1.0);
  float much = x * x * (3.0 - 2.0 * x);
  return Body(much, mix(cover.z, cover.w, deep) * much * much, mix(uTall.x, uTall.y, deep), 3.0 * x * (1.0 - x) / blur * (under ? 2.0 * m : 2.0 - 2.0 * m));
}

float swellOf(vec4 b) { return 0.35 + 1.3 * b.a; } // 細かい凹凸の強さ。なだらかな所と、わき立つ所がある
float lumpsOf(vec4 a, vec4 b, vec4 c, vec4 d) { return dot(uRelief, vec4(a.r - 0.5, b.r - 0.5, vec2(c.r - 0.58, d.r - 0.58) * swellOf(b))); }

// 濃さ t の所の、面の高さ。ふちでは、上の面と下の面が、まん中で合わさる
float faceAt(float t, float tall, float lumps, float hang) {
  float middle = 0.5 * (uShelf.x + uShelf.y), part = 0.5 * (uShelf.x - uShelf.y) * t * (2.0 - t);
#ifdef UNDER
  return middle - tall * (part + t * uShelf.z * hang);
#else
  return middle + tall * (part + t * lumps);
#endif
}
`;

export class Deck {
  readonly top: number;  // 上の面と下の面の、おおよその高さ(m)
  readonly base: number;
  readonly whole: boolean; // すき間がなく、向こうが見えないか
  readonly faces: THREE.Mesh[] = []; // 上から見下ろす面と、下から見上げる面
  readonly uniforms: Record<string, THREE.IUniform>;
  private readonly turns: THREE.Vector4[] = [];
  private readonly shifts: [number, number][] = [];
  private readonly levels: number;
  private readonly grid: NestedGrid;
  private readonly hang: number;
  private readonly materials: THREE.ShaderMaterial[];

  // roof は、すぐ上にある、すき間のある層。その影を、この層に落とす
  constructor(readonly spec: DeckSpec, heights: readonly [top: number, base: number], salt: number, private readonly gap: Opening | null, private readonly roof: Deck | null,
    private readonly tiles: CloudTiles, private readonly plan: DeckPlan, far: number, shared: Record<string, THREE.IUniform>) {
    [this.top, this.base] = heights;
    const { cover, thick, tall, relief, scale, stretch, paint, low, high, soft } = spec;
    this.whole = Math.min(...cover) > 1.4;
    this.hang = Math.min(0.35 * (this.top - this.base), 0.8 * relief[2]);
    const { half, cell } = plan;
    this.levels = Math.max(4, Math.ceil(Math.log2(far / (half * cell))) + 1);
    for (let k = 0; k < OCTAVES; k++) {
      const turn = degToRad(k < 2 ? [4, -9][k] : [31, 77][k - 2] + 17 * salt); // 引き伸ばす模様は、東西にそろえる
      const long = 1000 * scale[k];
      const wide = long * (k < 2 ? stretch : 1);
      this.turns.push(new THREE.Vector4(Math.cos(turn) / wide, Math.sin(turn) / wide, -Math.sin(turn) / long, Math.cos(turn) / long));
      this.shifts.push([(salt * 0.381 + k * 0.618) % 1, (salt * 0.724 + k * 0.271) % 1]);
    }
    this.uniforms = {
      ...shared,
      uTurn: { value: this.turns },
      uAt: { value: this.turns.map(() => new THREE.Vector2()) },
      uRelief: { value: new THREE.Vector4(...relief) },
      uShelf: { value: new THREE.Vector4(this.top, this.base, this.hang, 1 / (1000 * scale[1])) },
      uCover: { value: new THREE.Vector4(...cover, ...thick) },
      uTall: { value: new THREE.Vector2(...tall) },
      uSoft: { value: soft },
      uFaces: { value: new THREE.Vector2(1, 1) },
      uShield: { value: new THREE.Vector2() },
      uGap: { value: new THREE.Vector4(0, 0, 0, 0) },
      uTexel: { value: new THREE.Vector4(...scale.map((km) => TILE / (1000 * km))) },
      uOrigin: { value: Array.from({ length: this.levels }, () => new THREE.Vector2()) },
      uCell: { value: cell },
      uFirst: { value: 0 },
      uGrain: { value: cell },
      uPaint: { value: new THREE.Vector4(...paint) },
      uLow: { value: new THREE.Vector3(...low) },
      uHigh: { value: new THREE.Vector3(...high) },
      uDay: { value: new THREE.Vector3(1, 1, 1) }, // DeckLight
      uTint: { value: new THREE.Vector3(1, 1, 1) },
      uMono: { value: 0 },
      ...(roof ? { uRoofTurn: roof.uniforms.uTurn, uRoofAt: roof.uniforms.uAt, uRoofCover: roof.uniforms.uCover, uRoofGap: roof.uniforms.uGap, uRoof: { value: new THREE.Vector3(roof.base, roof.spec.soft, 1 / (1000 * roof.spec.scale[1])) } } : {}),
    };
    this.grid = (grids.get(half) ?? grids.set(half, createNestedGrid(RINGS, half)).get(half)!).twin();
    this.materials = [false, true].map((under) => this.material(under));
    for (const material of this.materials) {
      const mesh = new THREE.Mesh(this.grid.geometry, [material]);
      mesh.frustumCulled = false; // 頂点はシェーダで動かす
      this.faces.push(mesh);
    }
  }

  private material(under: boolean): THREE.ShaderMaterial {
    const { plan: { half, shadows }, levels } = this;
    return new THREE.ShaderMaterial({
      defines: { ...(under ? { UNDER: '' } : {}), ...(this.whole ? { WHOLE: '' } : {}), ...(this.roof ? { ROOF: '' } : {}), ...(this.gap && !this.whole ? { GAP: '' } : {}) },
      uniforms: this.uniforms,
      side: THREE.DoubleSide,
      transparent: !this.whole,
      vertexShader: /* glsl */ `
        uniform sampler2D uPuffs, uFlow;
        uniform vec2 uOrigin[${levels}];
        uniform vec4 uTexel;
        uniform float uCell, uGrain, uRadius;
        uniform int uFirst;
        uniform vec4 uCentre; // 中心の緯度の正弦と余弦(写した球の上での)、もとの緯度、経度の倍率(plane.ts)
        uniform vec4 uBend;   // 緯度の差の直し方の係数と、中心の経度
        ${PATTERN_GLSL}
        ${MILK_GLSL}
        varying vec2 vFrom; // カメラから見た、平面での位置
        varying vec3 vRay;
        varying float vY;
        varying vec2 vMap;  // 惑星の地図での位置
        flat varying vec3 vHole; // 1つ細かい段が受け持つ四角。中心と、広がりの半分
        vec2 mapAt(vec2 p) {
          float far = length(p), c = far / uRadius;
          float share = far > 0.0 ? sin(c) / far : 0.0;
          float east = p.x * share, north = -p.y * share, up = cos(c);
          float d = asin(clamp(up * uCentre.x + north * uCentre.y, -1.0, 1.0)) - atan(uCentre.x, uCentre.y);
          float lat = uCentre.z + d * (uBend.x + d * (uBend.y + d * uBend.z));
          float lon = uBend.w + atan(east, up * uCentre.y - north * uCentre.x) / uCentre.w;
          return vec2(lon / 6.2831853 + 0.5, 0.5 - lat / 3.14159265);
        }
        // 平面での、カメラから見た位置と高さを、惑星の丸みに沿った位置に直す(site/plane.ts の bend と同じ)
        vec3 bent(vec2 from, float h) {
          float a = length(from) / uRadius, s = sin(0.5 * a);
          float wide = (1.0 + h / uRadius) * (a > 1e-4 ? sin(a) / a : 1.0);
          return vec3(from.x * wide, h - cameraPosition.y - 2.0 * s * s * (uRadius + h), from.y * wide);
        }
        void main() {
          int level = int(position.y) + uFirst;
          vFrom = uOrigin[level] + position.xz * uCell * float(1 << level);
          vHole = position.y > 0.5 ? vec3(uOrigin[level - 1], ${(half / 2).toFixed(1)} * uCell * float(1 << level)) : vec3(0.0);
          // 模様の細かさは、カメラからの距離だけで決める。段の境目でも、形がそろう
          float grain = max(uGrain, ${(2 / half).toFixed(5)} * max(abs(vFrom.x), abs(vFrom.y)));
          vec4 lod = log2(max(grain * uTexel, 1.0));
          vec4 a = textureLod(uFlow, tileAt(uTurn[0], uAt[0], vFrom), lod.x), b = textureLod(uFlow, tileAt(uTurn[1], uAt[1], vFrom), lod.y);
          vec4 c = textureLod(uPuffs, tileAt(uTurn[2], uAt[2], vFrom), lod.z), d = textureLod(uPuffs, tileAt(uTurn[3], uAt[3], vFrom), lod.w);
        #ifdef WHOLE
          Body body = Body(1.0, 1.0, 1.0, 0.0);
        #else
          Body body = bodyOf(a, b, uCover, uSoft, length((vFrom - uGap.xy) * uGap.zw), grain * uShelf.w);
        #endif
          vY = faceAt(body.much, body.tall, lumpsOf(a, b, c, d), c.r);
          vRay = bent(vFrom, vY);
          vMap = mapAt(cameraPosition.xz + vFrom);
          vMilk = milkHere();
          gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRay, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec4 uPaint;
        uniform vec3 uLow, uHigh, uDay, uTint;
        uniform vec4 uTexel;
        uniform float uBright;
        uniform float uMono; // 地図の色だけで描くときの明るさ。0なら、ふつうの雲の色
        uniform vec3 uLines; // 経緯線の濃さと、緯度と経度の間隔(度)
        uniform vec2 uFaces;  // 上の面と下の面に、雲の厚さをどう分けるか
        uniform vec2 uShield; // カメラとの間にある層の高さ。y が0なら、ない
        ${HAZE_GLSL}
        ${PATTERN_GLSL}
        varying vec2 vFrom;
        varying vec3 vRay;
        varying float vY;
        varying vec2 vMap;
        flat varying vec3 vHole;

      #ifndef UNDER
        // 日ざしの来るほうの盛り上がりが落とす影。影の届く間では高さの変わらない、いちばん大きな模様は数えない
        float shadowAt(vec2 p, float here, float swell, float t, float foot) {
          float much = smoothstep(0.25, 0.6, t); // 薄く平らな雲では、影が見えないので計算しない
          if (much <= 0.0) return 1.0;
          float side = length(uSun.xz), rise = uSun.y / side, lit = 1.0;
          vec2 lod = log2(max(0.4 * foot * uTexel.yz, 1.0));
          for (int i = 0; i < ${shadows}; i++) {
            float far = uRelief.z * (0.35 + 0.75 * float(i) + 0.35 * float(i * i));
            vec2 q = p + uSun.xz / side * far;
            vec4 b = textureLod(uFlow, tileAt(uTurn[1], uAt[1], q), lod.x), c = textureLod(uPuffs, tileAt(uTurn[2], uAt[2], q), lod.y);
            float over = (b.r - 0.5) * uRelief.y + (c.r - 0.58) * uRelief.z * swell - here - far * rise;
            lit = min(lit, 1.0 - smoothstep(-0.05, 0.16, over / uRelief.z));
          }
          return mix(1.0, lit, t * much);
        }
        #ifdef ROOF
        uniform vec4 uRoofTurn[${OCTAVES}];
        uniform vec2 uRoofAt[${OCTAVES}];
        uniform vec4 uRoofCover, uRoofGap;
        uniform vec3 uRoof; // 上の層の高さ、ふちのぼけ、模様の細かさ
        // 上の層のすき間から届く、日ざしの割合
        float throughRoof(vec2 p, float foot) {
          vec2 q = p + uSun.xz * (uRoof.x - vY) / max(uSun.y, 0.12);
          vec4 a = texture2D(uFlow, tileAt(uRoofTurn[0], uRoofAt[0], q)), b = texture2D(uFlow, tileAt(uRoofTurn[1], uRoofAt[1], q));
          return exp(-bodyOf(a, b, uRoofCover, uRoof.y, length((q - uRoofGap.xy) * uRoofGap.zw), foot * uRoof.z).thick / max(uSun.y, 0.12));
        }
        #endif
      #endif

        float line(float value) { // value が整数になる所に引く線。細かすぎる所では消す
          float px = fwidth(value);
          return (1.0 - smoothstep(0.05, 1.05, abs(fract(value + 0.5) - 0.5) / max(px, 1e-7))) * clamp(0.16 / px - 0.6, 0.0, 1.0);
        }

        void main() {
          float foot = length(fwidth(vFrom));
        #ifndef WHOLE
          // 段どうしは少し重ねてある。すき間のある雲では、重なりが二重に透けるので、細かい段だけを残す
          vec2 inside = abs(vFrom - vHole.xy);
          if (max(inside.x, inside.y) < vHole.z) discard;
        #endif
        #ifdef GAP
          // 切れ目の中にない雲と、間の層が閉じている所の向こうは、見えない。早く抜けて、計算を省く
          if (uCover.x + uSoft < 0.0 && length((vFrom - uGap.xy) * uGap.zw) < ${(RIM[0] - 0.2).toFixed(2)}) discard;
          if (uShield.y > 0.0) {
            float far = length(vFrom), k = 0.5 / uRadius, to = uShield.x - cameraPosition.y;
            float b = k * far - (vY - cameraPosition.y) / far;
            float s = 2.0 * abs(to) / (sqrt(max(b * b + 4.0 * k * to, 0.0)) - sign(to) * b); // 見通す線が、惑星の丸みに沿ったその高さを横切る所
            if (length((vFrom * s / far - uGap.xy) * uGap.zw) > ${(BANK[0] + 0.47).toFixed(2)}) discard;
          }
        #endif
          vec4 a = texture2D(uFlow, tileAt(uTurn[0], uAt[0], vFrom)), b = texture2D(uFlow, tileAt(uTurn[1], uAt[1], vFrom));
          vec4 c = texture2D(uPuffs, tileAt(uTurn[2], uAt[2], vFrom)), d = texture2D(uPuffs, tileAt(uTurn[3], uAt[3], vFrom));
          float s = length(vRay);
          vec3 way = vRay / s;
        #ifdef WHOLE
          float alpha = 1.0, t = 1.0, edge = 0.0, tall = 1.0, solid = 1.0;
        #else
          Body body = bodyOf(a, b, uCover, uSoft, length((vFrom - uGap.xy) * uGap.zw), foot * uShelf.w);
          float t = body.much, edge = body.edge, tall = body.tall;
          float solid = 1.0 - exp(-1.3 * body.thick);                              // 日ざしを通さない割合
        #ifdef UNDER
          float face = uFaces.y;
        #else
          float face = uFaces.x;
        #endif
          float alpha = 1.0 - exp(-face * body.thick / max(abs(way.y), mix(0.34, 0.12, tall))); // 薄く平らな雲ほど、横から見ても透ける
          if (alpha < 0.01) discard;
        #endif
          // 地図の1画素は約100 kmなので、それより細かい模様を、流れの模様で足す
          vec2 stir = vec2(b.a - 0.5, a.a - 0.5) * vec2(0.0005, 0.0009);
          vec3 albedo = mix(pow(texture2D(uMap, vMap + stir).rgb, vec3(2.2)) * 2.0 * uBright, uPaint.rgb, uMono > 0.0 ? 0.0 : uPaint.a);
          float high = clamp(0.56 * c.r + 0.22 * d.r + 0.35 * (b.a - 0.5) + 0.45 * (a.r + b.r - 1.0) + 0.14, 0.0, 1.0);
          albedo *= uMono > 0.0 ? vec3(uMono) : mix(uLow, uHigh, high) * (0.9 + 0.2 * a.a);
        #ifdef UNDER
          vec3 light = albedo * uTint * uDay.z * (0.32 + 0.95 * (1.0 - c.r) + 0.35 * b.a) * mix(1.7, 1.0, solid);
        #else
          float lumps = lumpsOf(a, b, c, d), swell = swellOf(b);
          vec2 flow = leanOf(0, a, ${FLOW_SLOPE.toFixed(1)}), swirl = leanOf(1, b, ${FLOW_SLOPE.toFixed(1)});
          vec2 rise = uRelief.x * flow + uRelief.y * swirl + swell * (uRelief.z * leanOf(2, c, ${PUFF_SLOPE.toFixed(1)}) + uRelief.w * leanOf(3, d, ${PUFF_SLOPE.toFixed(1)}));
          rise = tall * (t * rise + edge * (flow + swirl) * ((uShelf.x - uShelf.y) * (1.0 - t) + lumps));
          vec3 n = normalize(vec3(-rise.x, 1.0, -rise.y));
          float sun = max((dot(n, uSun) + 0.3) / 1.3, 0.0) * shadowAt(vFrom, lumps - uRelief.x * (a.r - 0.5), swell, t * tall, foot);
          sun = mix(0.62, sun, solid); // 薄い雲は、光が回って、陰ができない
        #ifdef ROOF
          sun *= throughRoof(vFrom, foot);
        #endif
          float open = mix(0.8, (0.45 + 0.55 * c.r) * (0.6 + 0.4 * n.y), solid); // くぼんだ所ほど、空の光が届かない
          float ahead = pow(max(dot(way, uSun), 0.0), 6.0);
          vec3 light = albedo * uTint * (vec3(1.0, 0.97, 0.92) * uDay.x * sun * (1.15 + 0.6 * ahead) + vec3(0.9, 0.96, 1.06) * uDay.y * open);
        #endif
          vec3 color = developed(throughAir(light, way, vY - cameraPosition.y, s));
          vec3 ink = mix(vec3(0.75, 0.92, 1.0), vec3(0.05, 0.14, 0.28), smoothstep(0.5, 0.62, dot(color, vec3(0.3, 0.6, 0.1)))); // 明るい雲の上では、暗い線にする
          if (uLines.x > 0.0) color = mix(color, ink, 0.45 * uLines.x * max(line((0.5 - vMap.y) * 180.0 / uLines.y), line((vMap.x - 0.5) * 360.0 / uLines.z)));
          gl_FragColor = vec4(color, alpha);
        }
      `,
    });
  }

  // ---- 機体の側での計算 ----

  private read(name: 'puffs' | 'flow', k: number, x: number, z: number, channel: number): number {
    const { x: a, y: b, z: c, w: d } = this.turns[k];
    const u = (a * x + b * z + this.shifts[k][0]) * TILE - 0.5;
    const v = (c * x + d * z + this.shifts[k][1]) * TILE - 0.5;
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [fu, fv] = [u - i, v - j];
    const data = this.tiles[name];
    const mask = TILE - 1;
    const at = (p: number, q: number) => data[4 * ((q & mask) * TILE + (p & mask)) + channel];
    return ((at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv) / 255;
  }

  // 切れ目の楕円の、外にいる割合。雲が空をおおう割合に使うものと、厚さに使うもの。ruffle は、ふちの乱れ
  private outside(x: number, z: number, ruffle: number): [cover: number, thick: number] {
    const { gap } = this;
    if (!gap) return [1, 1];
    const off = Math.hypot((x - gap.at.x) / gap.reach[0], (z - gap.at.z) / gap.reach[1]) + ruffle;
    return [smoothstep(off, ...RIM), smoothstep(off, ...BANK)];
  }

  // その場所の雲の濃さ(0で切れ目、1で厚い雲)と、上の面と下の面の高さ。描くときと同じ式
  at(x: number, z: number): { body: number; top: number; base: number } {
    const { spec: { cover, relief, soft, tall: [flat, full] }, top, base } = this;
    const [a, b, c, d] = [this.read('flow', 0, x, z, 0), this.read('flow', 1, x, z, 0), this.read('puffs', 2, x, z, 0), this.read('puffs', 3, x, z, 0)];
    const ruffle = this.read('flow', 1, x, z, 3);
    let [body, tall] = [1, full];
    if (!this.whole) {
      const m = (a + b) / 2;
      const level = m < 0.5 ? 2 * m * m : 1 - 2 * (1 - m) ** 2;
      const [out, deep] = this.outside(x, z, 0.35 * (ruffle - 0.5));
      const share = cover[0] + (cover[1] - cover[0]) * out;
      tall = flat + (full - flat) * deep;
      body = smoothstep(level, 1 - share - soft, 1 - share + soft);
    }
    const lumps = relief[0] * (a - 0.5) + relief[1] * (b - 0.5) + (relief[2] * (c - 0.58) + relief[3] * (d - 0.58)) * (0.35 + 1.3 * ruffle);
    const middle = (top + base) / 2;
    const half = ((top - base) / 2) * body * (2 - body);
    return { body, top: middle + tall * (half + body * lumps), base: middle - tall * (half + body * this.hang * c) };
  }

  // 光をさえぎる割合。細かい切れ目は、ならして見る
  shade(x: number, z: number): number {
    const { cover, thick } = this.spec;
    const [out, deep] = this.outside(x, z, 0);
    return clamp(cover[0] + (cover[1] - cover[0]) * out, 0, 1) * (1 - Math.exp(-0.7 * (thick[0] + (thick[1] - thick[0]) * deep)));
  }

  // ---- 描く用意 ----

  // near は、この雲までの距離。reach は、見える果てまでの距離
  follow(eye: THREE.Vector3, near: number, reach: number, view: ViewWedge, { sun, sky, passed, tint }: DeckLight): void {
    const { uniforms: u, plan: { half, fine, cell }, levels } = this;
    const grain = Math.max(cell, near / fine);
    const first = clamp(Math.floor(Math.log2(grain / cell)), 0, levels - 4);
    u.uFirst.value = first;
    u.uGrain.value = grain;
    u.uOrigin.value.forEach((origin: THREE.Vector2, level: number) => {
      const s = 2 * cell * 2 ** level; // 格子の2倍きざみで追いかけ、頂点が同じ場所に乗り続けるようにする
      origin.set(Math.floor(eye.x / s) * s - eye.x, Math.floor(eye.z / s) * s - eye.z);
    });
    u.uDay.value.set(sun, sky, passed);
    u.uTint.value.copy(tint);
    const rings = Math.ceil(Math.log2(reach / (half * cell * 2 ** first))) + 1;
    this.grid.aim(view, false, clamp(rings, 2, Math.min(RINGS, levels - first)));
  }

  // どの面を描くか。すき間のある層では、近くにいるときだけ、両方の面を向こう側から順に重ねる。off は、この層までの距離で、order は、層どうしの順
  show(above: boolean, below: boolean, off: number, order: number): void {
    const { faces, materials, whole } = this;
    const first = above ? 1 : 0; // 向こう側の面
    const back = above || below ? 1 - smoothstep(off, 1500, 6000) : 1; // 向こう側の面に分ける厚さ
    this.uniforms.uFaces.value.set(...(first ? [2 - back, back] : [back, 2 - back]));
    faces.forEach((face, i) => {
      face.visible = whole ? (i === 0 ? above : below) : i !== first || back > 0;
      face.renderOrder = order + (i === first ? 0 : 1e-7);
      materials[i].depthWrite = whole || i !== first; // 2つの面が重なる薄い雲で、まだらにならないようにする
    });
  }

  // カメラとの間にある層の高さ
  shield(height: number | null): void {
    this.uniforms.uShield.value.set(height ?? 0, height === null ? 0 : 1);
  }

  hide(): void {
    for (const face of this.faces) face.visible = false;
  }

  // カメラの真下が、模様と切れ目のどこに当たるか。下の層の影にも使うので、描かない層でも求める
  place({ x, z }: THREE.Vector3): void {
    const { uniforms: u, turns, shifts, gap } = this;
    turns.forEach(({ x: a, y: b, z: c, w: d }, k) => {
      u.uAt.value[k].set(euclideanModulo(a * x + b * z + shifts[k][0], 1), euclideanModulo(c * x + d * z + shifts[k][1], 1));
    });
    if (gap) u.uGap.value.set(gap.at.x - x, gap.at.z - z, 1 / gap.reach[0], 1 / gap.reach[1]);
    else u.uGap.value.set(1e9, 0, 1, 1);
  }

  close(): void {
    for (const material of this.materials) material.dispose();
    const { geometry } = this.grid;
    geometry.deleteAttribute('position'); // 頂点は、ほかの雲と共有しているので残す
    geometry.setIndex(null);
    geometry.dispose();
  }
}
