import * as THREE from 'three';
import { fetchIds, loadRocks } from '../sky/rocks';
import type { Rocky } from '../sky/rocks';
import type { Sheet, Unit } from '../sky/strata';
import type { Keyed, Spot } from './charted';

// ============================================================
// 地質図を、惑星の上に塗る(FR-82)
//  - 地図は、どの単元かを表す番号の升目(4096×2048)。作り方は tools/planets/geology.py
//  - 番号は混ぜられないので、まわりの4つの升目の重みを番号ごとに足し、いちばん重い番号の色で塗る。境目は、なめらかな線になる。
//    読み取り(idAt)も、同じ計算で決めるので、見えている色と食い違わない
//  - 升目が画面の1画素より細かくなる遠くからは、色を平均した画像に替える。ちらつきを防ぐため
// ============================================================

export type By = 'rock' | 'era'; // 成り立ちで塗るか、時代で塗るか
export const isBy = (layer: string): layer is By => layer === 'rock' || layer === 'era';

const MOST = 9; // 極の近くで、横にまとめる升目の数の上限(2の9乗)

// 番号の升目から、そこの色を求める。a は、どれだけ塗るか(地図のない所や、選ばれていない仲間は0)。mark は、境目の線の濃さ
export const ROCK_GLSL = /* glsl */ `
uniform sampler2D uRock, uInks, uTint; // 番号の升目、番号ごとの色、色を平均した画像
vec4 inkOf(float id) { return texelFetch(uInks, ivec2(int(id), 0), 0); }
vec4 rocks(vec2 map, out float mark) {
  ivec2 full = textureSize(uRock, 0);
  vec2 size = vec2(full);
  float y = map.y * size.y - 0.5;
  float row = clamp(floor(y), -1.0, size.y - 1.0);
  // 極の近くでは升目が横に細くなるので、まとめて、正方形に近づける
  float thin = sin(3.14159265 * clamp((row + 1.0) / size.y, 0.0, 1.0));
  float step_ = exp2(clamp(floor(-log2(max(thin, 1e-6))), 0.0, ${MOST}.0));
  float wide = size.x / step_;
  float x = map.x * wide - 0.5;
  vec2 at = vec2(x - floor(x), clamp(y - row, 0.0, 1.0));
  ivec2 rows = clamp(ivec2(int(row), int(row) + 1), 0, full.y - 1);
  vec2 cols = mod(vec2(floor(x), floor(x) + 1.0), wide) * step_ + floor(0.5 * step_);
  vec4 id = floor(255.0 * vec4(
    texelFetch(uRock, ivec2(int(cols.x), rows.x), 0).r, texelFetch(uRock, ivec2(int(cols.y), rows.x), 0).r,
    texelFetch(uRock, ivec2(int(cols.x), rows.y), 0).r, texelFetch(uRock, ivec2(int(cols.y), rows.y), 0).r) + 0.5);
  vec4 left = vec4(1.0 - at.x, at.x, 1.0 - at.x, at.x);
  vec4 down = vec4(1.0 - at.y, 1.0 - at.y, at.y, at.y);
  vec4 part = left * down;
  vec4 sum = vec4(dot(part, vec4(equal(id, id.xxxx))), dot(part, vec4(equal(id, id.yyyy))), dot(part, vec4(equal(id, id.zzzz))), dot(part, vec4(equal(id, id.wwww))));
  float most = max(max(sum.x, sum.y), max(sum.z, sum.w)) - 1e-6;
  float top = sum.x >= most ? id.x : sum.y >= most ? id.y : sum.z >= most ? id.z : id.w;
  vec4 rest = sum * vec4(notEqual(id, vec4(top)));
  float next = max(max(rest.x, rest.y), max(rest.z, rest.w)) - 1e-6;
  float under = next <= 0.0 ? top : rest.x >= next ? id.x : rest.y >= next ? id.y : rest.z >= next ? id.z : id.w;
  vec4 ink = inkOf(top), other = inkOf(under);

  // 画面の1画素が、升目いくつ分か
  vec2 dx = dFdx(map), dy = dFdy(map);
  dx.x -= floor(dx.x + 0.5);
  dy.x -= floor(dy.x + 0.5);
  float dense = max(length(dx * vec2(size.x * thin, size.y)), length(dy * vec2(size.x * thin, size.y)));
  // 境目までの長さ(px)。重みの差の変わり方から求める
  mark = 0.0;
  if (under != top) {
    vec4 side = vec4(equal(id, vec4(top))) - vec4(equal(id, vec4(under)));
    vec2 lean = vec2(dot(side * vec4(-1.0, 1.0, -1.0, 1.0), down) * wide, dot(side * vec4(-1.0, -1.0, 1.0, 1.0), left) * size.y);
    float away = dot(part, side) / max(length(vec2(dot(lean, dx), dot(lean, dy))), 1e-6);
    ink = mix(other, ink, clamp(0.5 + away, 0.5, 1.0));
    mark = (1.0 - smoothstep(0.2, 1.3, away)) * max(ink.a, other.a) * (1.0 - smoothstep(0.22, 0.55, dense));
  }
  ink.rgb *= ink.a;
  if (dense > 0.4) {
    vec4 a = inkOf(id.x), b = inkOf(id.y), c = inkOf(id.z), d = inkOf(id.w);
    vec4 even = part.x * vec4(a.rgb * a.a, a.a) + part.y * vec4(b.rgb * b.a, b.a) + part.z * vec4(c.rgb * c.a, c.a) + part.w * vec4(d.rgb * d.a, d.a);
    ink = mix(ink, even, smoothstep(0.4, 0.8, dense));
  }
  return mix(ink, texture2D(uTint, map), smoothstep(0.9, 1.7, dense));
}
`;

function plate(data: Uint8Array<ArrayBuffer>, wide: number, tall: number, format: THREE.PixelFormat): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, wide, tall, format);
  texture.wrapS = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

type Strata = typeof import('../sky/strata');

export class RockMap {
  readonly uniforms: Record<'uRock' | 'uInks' | 'uTint', THREE.IUniform<THREE.Texture>>;
  private readonly inks = new Uint8Array(256 * 4);
  private readonly tint: Uint8Array<ArrayBuffer>; // 色を平均した画像の、いちばん細かい段。升目の半分の細かさ
  private legend: Keyed | null = null; // いまの塗り方の凡例
  private by: By = 'rock';
  private chosen: number | null = null; // 凡例で選んだ仲間か時代の番号

  static async load(kind: Rocky, small: boolean): Promise<RockMap> {
    const [strata, grid] = await Promise.all([loadRocks(), fetchIds(kind, small)]);
    return new RockMap(strata, strata.SHEETS[kind], grid.ids, grid.wide, grid.tall);
  }

  private constructor(private readonly strata: Strata, readonly sheet: Sheet, private readonly ids: Uint8Array<ArrayBuffer>, private readonly wide: number, private readonly tall: number) {
    this.tint = new Uint8Array(wide * tall);
    const tint = plate(this.tint, wide / 2, tall / 2, THREE.RGBAFormat);
    tint.magFilter = THREE.LinearFilter;
    tint.minFilter = THREE.LinearMipmapLinearFilter;
    tint.generateMipmaps = true;
    tint.anisotropy = 8;
    this.uniforms = { uRock: { value: plate(ids, wide, tall, THREE.RedFormat) }, uInks: { value: plate(this.inks, 256, 1, THREE.RGBAFormat) }, uTint: { value: tint } };
    this.ink();
  }

  // 色の決め方を替える。選んだ仲間は、忘れる
  show(by: By): void {
    if (by === this.by) return;
    [this.by, this.chosen] = [by, null];
    this.ink();
  }

  // 凡例の、ある仲間(時代)だけを残して、ほかを写真に戻す。同じ物をもう一度選ぶと、全部に戻す
  choose(item: number | null): void {
    this.chosen = item === this.chosen ? null : item;
    this.ink();
  }

  get keyed(): Keyed {
    return this.legend ??= this.strata.keyedOf(this.sheet, this.by, this.chosen);
  }

  // 番号ごとの色を決め直す
  private ink(): void {
    const { sheet, by, chosen, inks, ids, wide, tall, tint, strata: { belongs, colorOf } } = this;
    this.legend = null;
    inks.fill(0);
    sheet.units.forEach((unit, i) => {
      const color = colorOf(sheet, unit, by);
      if (!color || (chosen !== null && !belongs(sheet, unit, by, chosen))) return;
      inks.set([1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)).concat(255), 4 * (i + 1));
    });
    const pairs = new Uint32Array(inks.buffer);
    const into = new Uint32Array(tint.buffer);
    for (let y = 1, at = 0; y < tall; y += 2) for (let x = 1; x < wide; x += 2) into[at++] = pairs[ids[y * wide + x]];
    this.uniforms.uInks.value.needsUpdate = true;
    this.uniforms.uTint.value.needsUpdate = true;
  }

  // そこの単元と、いま塗ってある色
  at(spot: Spot): { unit: Unit | null; color: string | null } {
    const unit = this.unitAt(spot);
    return { unit, color: unit && this.strata.colorOf(this.sheet, unit, this.by) };
  }

  // 地図のない所では null
  private unitAt({ lat, lon }: Spot): Unit | null {
    const { ids, wide, tall } = this;
    const y = ((90 - lat) / 180) * tall - 0.5;
    const row = Math.min(tall - 1, Math.max(-1, Math.floor(y)));
    const thin = Math.sin(Math.PI * Math.min(1, Math.max(0, (row + 1) / tall)));
    const step = 2 ** Math.min(MOST, Math.max(0, Math.floor(-Math.log2(Math.max(thin, 1e-6)))));
    const cells = wide / step;
    const x = ((lon + 180) / 360) * cells - 0.5;
    const [i, fx, fy] = [Math.floor(x), x - Math.floor(x), Math.min(1, Math.max(0, y - row))];
    const sums = new Map<number, number>();
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const id = ids[Math.min(tall - 1, Math.max(0, row + dy)) * wide + ((((i + dx) % cells) + cells) % cells) * step + (step >> 1)];
      sums.set(id, (sums.get(id) ?? 0) + (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy));
    }
    const most = Math.max(...sums.values());
    const id = [...sums].find(([, sum]) => sum >= most - 1e-6)![0];
    return this.sheet.units[id - 1] ?? null;
  }

  close(): void {
    for (const { value } of Object.values(this.uniforms)) value.dispose();
  }
}
