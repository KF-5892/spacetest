// 月の縦孔。溶岩の空洞の天井が抜けた穴で、静かの海で見つかったものの寸法に合わせてある。
// 地形を作る Web Worker と描画の両方から使うので、ここでは three.js に触れない。根拠は docs/03_surface-objects.md

export const PIT = {
  x: 200, // 平らな海の、大クレーターの噴出物が届かない所
  z: -1270,
  radius: 47,  // 垂直に落ちる穴の半径(平均)
  funnel: 71,  // その外側の、すり鉢になった部分の半径
  lip: 20,     // すり鉢の深さ
};

// 穴の縁は真円ではなく、直径は向きによって88〜100mほど
export function pitRadius(angle: number): number {
  return PIT.radius + 2.4 * Math.cos(2 * angle + 0.7) + 0.9 * Math.sin(5 * angle + 2) + 0.5 * Math.sin(11 * angle);
}

// 穴の中心から (x, z) の底の高さ。穴の縁を0とする。北東の縁の下が最も高く(まわりの地面から112m下)、
// そこから四方へ下る。東側は急で、西の壁の奥では、まわりの地面から135mの深さになる
export function pitFloor(x: number, z: number): number {
  const [dx, dz] = [x - 27, z + 27];
  return -92 - 0.235 * (Math.hypot(dx, dz, 8) - 8) - 0.15 * Math.max(dx, 0);
}

// 上の2つと同じ式のシェーダ版
export const PIT_GLSL = /* glsl */ `
float pitRadius(float angle) {
  return ${PIT.radius.toFixed(1)} + 2.4 * cos(2.0 * angle + 0.7) + 0.9 * sin(5.0 * angle + 2.0) + 0.5 * sin(11.0 * angle);
}
float pitFloor(vec2 p) {
  p -= vec2(27.0, -27.0);
  return -92.0 - 0.235 * (length(vec3(p, 8.0)) - 8.0) - 0.15 * max(p.x, 0.0);
}
`;

// 縦孔の中心から見た位置。地形は size ごとに繰り返すので、最も近いものから測る
export function fromPit(x: number, z: number, size: number): [number, number] {
  const wrap = (d: number) => d - size * Math.round(d / size);
  return [wrap(x - PIT.x), wrap(z - PIT.z)];
}
