import * as THREE from 'three';
import type { PlanetKind } from './bodies';
import { poleAt } from './orbits';

// ============================================================
// 惑星の見かけの明るさ(等級)。Mallama・Hilton 2018(arXiv:1808.01973)の式
//  - 太陽からの距離と、見る所からの距離(天文単位)、太陽・惑星・見る所のなす角(位相角、度)で決まる
//  - 火星の自転と季節による変化(0.06等以下)と、天王星の向きによる変化(0.06等以下)は入れていない
//  - 土星の輪の明るさは、地球から見たとき(位相角6.5度まで)の式しかない。それより斜めから見るときは、輪を除いた明るさになる
// ============================================================

const sum = (x: number, ...terms: number[]) => terms.reduce((total, term, n) => total + term * x ** n, 0);

const PHASE: Record<PlanetKind, (a: number, rings: number) => number> = {
  mercury: (a) => sum(a, -0.613, 6.328e-2, -1.6336e-3, 3.3644e-5, -3.4265e-7, 1.6893e-9, -3.0334e-12),
  venus: (a) => (a <= 163.7 ? sum(a, -4.384, -1.044e-3, 3.687e-4, -2.814e-6, 8.938e-9) : sum(a, 236.05828, -2.81914, 8.39034e-3)),
  earth: (a) => sum(a, -3.99, -1.06e-3, 2.054e-4),
  mars: (a) => (a <= 50 ? sum(a, -1.601, 0.02267, -1.302e-4) : sum(a, -0.367, -0.02573, 3.445e-4)),
  jupiter: (a) => (a <= 12 ? sum(a, -9.395, -3.7e-4, 6.16e-4) : -9.428 - 2.5 * Math.log10(Math.max(1e-4, sum(a / 180, 1, -1.507, -0.363, -0.062, 2.809, -1.876)))),
  saturn: (a, rings) => (a <= 6.5 ? -8.914 - 1.825 * rings + 0.026 * a - 0.378 * rings * Math.exp(-2.25 * a) : sum(a, -8.94, 2.446e-4, 2.672e-4, -1.505e-6, 4.767e-9)),
  uranus: (a) => sum(a, -7.11, 6.587e-3, 1.045e-4),
  neptune: (a) => sum(a, -7, 7.944e-3, 9.617e-5),
};

// eye から見た、at にある惑星の明るさ。どちらも太陽から見た位置(天文単位)
export function magnitudeOf(kind: PlanetKind, eye: THREE.Vector3, at: THREE.Vector3, date: number): number {
  const [toEye, toSun] = [eye.clone().sub(at), at.clone().negate()];
  const [far, sun] = [toEye.length(), toSun.length()];
  let rings = 0; // 輪の傾き(正弦)。太陽と見る所が、輪の同じ側にあるときだけ明るく見える
  if (kind === 'saturn') {
    const pole = poleAt(kind, date);
    const [a, b] = [pole.dot(toEye) / far, pole.dot(toSun) / sun];
    rings = Math.sqrt(Math.max(0, a * b));
  }
  return 5 * Math.log10(far * sun) + PHASE[kind](THREE.MathUtils.radToDeg(toEye.angleTo(toSun)), rings);
}
