import type { CityName } from './palette';

// 地面の塗り方。色は、反射率の平方根(0.45 で割ったもの)で持つ。衛星写真の画像と同じ持ち方

const TRAFFIC: Record<CityName, { left: boolean; dash: [number, number]; centre: string; gauge: number }> = {
  tokyo: { left: true, dash: [5, 10], centre: 'vec3(0.98)', gauge: 1.067 },
  newyork: { left: false, dash: [3, 12], centre: 'vec3(0.95, 0.74, 0.26)', gauge: 1.435 },
  paris: { left: false, dash: [3, 10], centre: 'vec3(0.98)', gauge: 1.435 },
};

export function paintsGlsl(city: CityName): string {
  const { left, dash, centre, gauge } = TRAFFIC[city];
  const f = (n: number) => n.toFixed(3);
  return /* glsl */ `
// 建物のあいだの地面。衛星写真では屋根と道の色が混ざっているので、市街では舗装の色へ寄せる
vec3 roughGround(vec3 seen, vec2 share, vec2 at) {
  vec4 n = noises(at * 0.043);
  vec4 fine = noises(at * 0.37);
  float town = smoothstep(0.35, 0.85, share.y) * (1.0 - smoothstep(0.2, 0.6, share.x));
  float grey = dot(seen, vec3(0.333));
  vec3 paved = mix(vec3(0.60, 0.595, 0.58), vec3(0.70, 0.68, 0.64), smoothstep(-0.3, 0.4, n.x + 0.4 * n.y)) * (0.8 + 0.4 * grey);
  // 緑の濃い所は、草木らしいむらを付ける
  float green = smoothstep(0.0, 0.10, seen.g - max(seen.r, seen.b) * 0.96);
  vec3 grown = seen * (1.0 + 0.35 * fine.x + 0.30 * n.z);
  vec3 c = mix(mix(seen, grown, green), paved, 0.72 * town * (1.0 - 0.75 * green));
  return clamp(c * (1.0 + 0.09 * fine.y + 0.07 * n.w), 0.0, 1.0);
}

vec4 plotColour(int kind, vec2 at) {
  vec4 n = noises(at * 0.06);
  vec4 fine = noises(at * 0.52);
  float v = 1.0 + 0.16 * n.x + 0.16 * fine.x;
  vec3 grass = mix(vec3(0.38, 0.49, 0.26), vec3(0.50, 0.55, 0.31), smoothstep(-0.2, 0.5, n.y + 0.4 * fine.z));
  if (kind == 1) return vec4(grass * v, 0.80);
  if (kind == 2) return vec4(vec3(0.29, 0.36, 0.20) * (1.0 + 0.3 * fine.x + 0.3 * n.x), 0.75);
  if (kind == 3) return vec4(mix(grass, vec3(0.52, 0.44, 0.33), smoothstep(0.05, 0.25, fine.y + 0.5 * n.w)) * v, 0.70);
  if (kind == 4) return vec4(vec3(0.37, 0.53, 0.29) * (1.0 + 0.05 * sign(sin(at.x * 0.9 + at.y * 0.45)) + 0.08 * fine.x), 0.92);
  if (kind == 5) return vec4(vec3(0.74, 0.715, 0.67) * (1.0 + 0.06 * fine.x + 0.05 * n.x), 0.86);
  if (kind == 6) return vec4(mix(vec3(0.42, 0.48, 0.32), vec3(0.72, 0.71, 0.69), step(0.08, noises(at * 1.4).x)) * v, 0.80);
  if (kind == 7) return vec4(vec3(0.84, 0.77, 0.62) * (1.0 + 0.08 * fine.x), 0.92);
  if (kind == 8) return vec4(vec3(0.66, 0.58, 0.46) * v, 0.85);
  if (kind == 9) return vec4(vec3(0.52, 0.52, 0.525) * (1.0 + 0.08 * fine.x), 0.90);
  if (kind == 10) return vec4(vec3(0.53, 0.48, 0.43) * (1.0 + 0.18 * fine.x), 0.88);
  if (kind == 11) return vec4(mix(vec3(0.74, 0.62, 0.47), vec3(0.45, 0.55, 0.42), step(0.2, n.x)) * v, 0.80);
  if (kind == 12) return vec4(vec3(0.68, 0.37, 0.28), 0.95);
  if (kind == 13) return vec4(mix(vec3(0.50, 0.54, 0.31), vec3(0.60, 0.51, 0.37), step(0.0, n.z)) * v, 0.75);
  if (kind == 14) return vec4(vec3(0.68, 0.67, 0.64) * (1.0 + 0.08 * fine.x), 1.0);
  return vec4(grass * v, 0.34);
}

vec3 walkColour(int code, vec2 at) {
  vec4 n = noises(at * 0.11);
  float tone = ${city === 'paris' ? '0.60' : city === 'newyork' ? '0.69' : '0.71'};
  return vec3(1.0, 0.985, 0.955) * tone * (1.0 + 0.08 * n.x + 0.05 * noises(at * 0.9).x);
}

// line: 線分に沿った位置, 横のずれ, 長さ, 幅の半分
vec3 roadColour(int code, vec2 at, vec4 line) {
  vec4 n = noises(at * 0.055);
  vec4 fine = noises(at * 0.8);
  if (code == 9 || code == 10) {
    vec3 c = vec3(0.50, 0.455, 0.41) * (1.0 + 0.22 * fine.x);
    float sleeper = uTexel < 0.45 ? smoothstep(0.2, 0.3, abs(fract(line.x / 0.62) - 0.5)) : 0.5;
    c = mix(c, vec3(0.60, 0.575, 0.54), 0.55 * sleeper * step(abs(line.y), 1.15));
    float rail = band(abs(abs(line.y) - ${f(gauge / 2)}), -0.09, 0.09);
    return mix(c, vec3(0.64, 0.60, 0.58), 0.9 * rail);
  }
  if (code == 7) return vec3(0.70, 0.675, 0.64) * (1.0 + 0.07 * fine.x + 0.06 * n.x);
  if (code == 8) return vec3(0.68, 0.645, 0.575) * (1.0 + 0.08 * fine.x + 0.06 * n.x);
  // 古い舗装は白っぽく、敷き直した所は黒い
  float age = smoothstep(-0.35, 0.35, noises(at * 0.012).y + 0.3 * n.y);
  vec3 c = mix(vec3(0.405, 0.41, 0.42), vec3(0.515, 0.515, 0.51), age);
  if (code == 6) c *= 1.06;
  // タイヤの通る所は、わずかに黒ずむ
  float lane = 2.0 * line.w / max(1.0, floor(2.0 * line.w / 3.3 + 0.5));
  float track = abs(abs(fract((line.y + line.w) / lane) - 0.5) - 0.25) * 4.0;
  c *= 1.0 - 0.05 * (1.0 - track) * step(2.5, line.w);
  return c * (1.0 + 0.06 * fine.x + 0.07 * n.x);
}

// 白線と横断歩道。flags: 1=始点が交差点, 2=終点が交差点。along: 線分の始点までの道のりと、道の全長
vec4 markColour(int code, int flags, vec4 line, vec2 along) {
  if (code == 11) {
    float s = line.x;
    float bars = uTexel < 0.5 ? smoothstep(-0.5, 0.5, (abs(fract(s / 0.95) - 0.5) - 0.25) * 0.95 / uTexel) : 0.5;
    float ends = band(s, 0.2, line.z - 0.2) * band(line.y, -1.75, 1.75);
    return vec4(vec3(0.96), 0.88 * bars * ends);
  }
  if (code > 5 || line.w < 2.0) return vec4(0.0);
  float s = along.x + clamp(line.x, 0.0, line.z);
  float gap = 6.5 + 0.9 * line.w;
  float fromStart = (flags & 1) != 0 ? s - gap : 1e3;
  float fromEnd = (flags & 2) != 0 ? along.y - s - gap : 1e3;
  float open = clamp(min(fromStart, fromEnd) / uTexel, 0.0, 1.0);
  float c = line.y;
  float total = 2.0 * line.w;
  float lanes = max(1.0, floor(total / 3.3 + 0.5));
  float wide = total / lanes;
  float q = (c + line.w) / wide;
  float k = floor(q + 0.5);
  float off = (q - k) * wide;
  bool middle = abs(k - 0.5 * lanes) < 0.1 && code != 0;
  vec3 colour = vec3(0.98);
  float ink = 0.0;
  if (code <= 4 && k > 0.5 && k < lanes - 0.5) {
    float on = middle && total > 8.0 ? 1.0 : clamp((abs(fract(s / ${f(dash[1])}) - 0.5) - ${f(0.5 - dash[0] / dash[1])}) * ${f(dash[1])} / uTexel + 0.5, 0.0, 1.0);
    ink = (middle ? ${city === 'newyork' ? 'band(abs(off), 0.08, 0.24)' : 'band(off, -0.09, 0.09)'} : band(off, -0.08, 0.08)) * on;
    if (middle) colour = ${centre};
  }
  if (code <= ${city === 'tokyo' ? 4 : 1}) ink = max(ink, band(abs(c), line.w - 0.55, line.w - 0.38));
  ink *= open;
  // 停止線。交差点へ向かう車線の側だけに引く
  float side = ${left ? '-1.0' : '1.0'};
  if (code >= 1) {
    float end = band(fromEnd, -0.5, 0.0) * step(0.15, c * side);
    float start = band(fromStart, -0.5, 0.0) * step(0.15, -c * side);
    ink = max(ink, max(end * float((flags & 2) != 0), start * float((flags & 1) != 0)) * band(abs(c), 0.0, line.w - 0.4));
  }
  return vec4(colour, 0.85 * ink);
}
`;
}
