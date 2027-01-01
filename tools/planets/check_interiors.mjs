// src/sky/interiors.ts の層の模型を確かめる
//   node check_interiors.mjs
//  - 模型の質量と慣性モーメント係数を、測った値と比べる
//  - 密度から計算した圧力を、研究に書かれている圧力と比べる(アプリのデータには入れていない、別の値)
import { build } from 'vite';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url).pathname;
const entry = join(mkdtempSync(join(tmpdir(), 'interiors-')), 'entry.ts');
writeFileSync(entry, `export * from '${root}src/sky/interiors.ts'; export { BODIES, massOf } from '${root}src/sky/bodies.ts';`);
const out = await build({ root, configFile: false, logLevel: 'silent', build: { write: false, minify: false, lib: { entry, formats: ['es'] } } });
const file = entry.replace('.ts', '.mjs');
writeFileSync(file, out[0].output[0].code);
const { BODIES, INSIDES, WITHIN, interiorOf, massOf, shellsCsv, depthsCsv } = await import(pathToFileURL(file));

let bad = 0;
const judge = (ok) => { if (!ok) bad++; return ok ? '○' : '×'; };
const near = (value, target, part) => Math.abs(value - target) <= part * target;

console.log('天体: 質量の倍率、慣性モーメント係数(模型 / 測定)、中心の圧力(GPa)、表面の重力(模型 / 質量と半径から)');
for (const kind of WITHIN) {
  const inside = interiorOf(kind);
  const { inertia, shells } = INSIDES[kind];
  const sorted = shells.every(({ top }, i) => top > (i ? shells[i - 1].top : 0)) && Math.abs(shells.at(-1).top - BODIES[kind].mean) < 1e-9;
  const firm = shells.every((_, i) => inside.meanDensity(i) > 0.05) && inside.look(0).density < 25;
  // 測った値の誤差の3倍か、0.6%のうち、大きい方まで
  const fits = !inertia || Math.abs(inside.inertia - inertia[0]) <= Math.max(3 * (inertia[1] ?? 0), 0.006 * inertia[0]);
  const top = inside.look(inside.radius).gravity;
  const weight = (6.6743e-11 * massOf(kind) * 1e24) / (1000 * BODIES[kind].mean) ** 2;
  console.log(`${judge(sorted && firm && near(inside.ratio, 1, 0.01) && fits && near(top, weight, 0.011))} ${BODIES[kind].name}: ×${inside.ratio.toFixed(4)}、${inside.inertia.toFixed(4)} / ${inertia ? inertia[0] + (inertia[1] ? `±${inertia[1]}` : '') : '─'}、${inside.look(0).pressure.toPrecision(4)}、${top.toPrecision(4)} / ${weight.toPrecision(4)}  ${shells.map(({ name }, i) => `${name} ${inside.meanDensity(i).toFixed(3)}`).join(' | ')}`);
}

// [天体, 中心からの距離(平均の半径に対する割合), 研究に書かれている圧力(GPa), 許すずれの割合, どの研究か]
const PRESSURES = [
  ['mercury', 2015.48 / 2439.4, 5.29, 0.03, 'arXiv 1806.02024'], ['mercury', 0, 35.77, 0.05, '同じ'],
  ['earth', 0.54622, 135.751, 0.01, 'PREM の表'], ['earth', 0.19173, 328.851, 0.01, '同じ'], ['earth', 0, 363.852, 0.01, '同じ'],
  ['mars', 1825 / 3389.5, 19, 0.1, 'PMC10600012(核とマントルの境目の、代表の値)'], ['mars', 1675 / 3389.5, 19, 0.1, '同じ'],
  ['jupiter', 0.87, 93, 0.25, 'arXiv 2401.12166(密度の分布とは別の模型)'], ['jupiter', 0.7, 450, 0.25, '同じ'], ['jupiter', 0.62, 790, 0.25, '同じ'], ['jupiter', 0.42, 2100, 0.25, '同じ'], ['jupiter', 0.1, 3900, 0.25, '同じ'],
  ['uranus', 0.772, 15, 0.05, 'arXiv 1207.2309'], ['uranus', 0.175, 550, 0.05, '同じ'], ['uranus', 0, 830, 0.05, '同じ'],
  ['neptune', 0.605, 150, 0.05, '同じ'], ['neptune', 0.147, 830, 0.05, '同じ'], ['neptune', 0, 1050, 0.05, '同じ'],
];
console.log('\n圧力(GPa): 計算 / 研究');
for (const [kind, part, target, allowed, from] of PRESSURES) {
  const { pressure } = interiorOf(kind).look(part * BODIES[kind].mean);
  console.log(`${judge(near(pressure, target, allowed))} ${BODIES[kind].name} ${part.toFixed(3)}: ${pressure.toPrecision(4)} / ${target}(${(100 * (pressure / target - 1)).toFixed(1)}%) ${from}`);
}
const core = interiorOf('saturn').look(0.59 * BODIES.saturn.mean).mass * massOf('saturn') / massOf('earth');
console.log(`${judge(Math.abs(core - 55.1) <= 1.7)} 土星の薄まった核の質量: 地球の${core.toFixed(1)}倍 / 55.1±1.7 arXiv 2104.13385`);
const metal = interiorOf('saturn').look(0.67 * BODIES.saturn.mean).pressure;
console.log(`${judge(near(metal, 100, 0.06))} 土星の金属水素の上の端: ${metal.toFixed(0)} GPa / 100`);

const rows = shellsCsv().trim().split('\r\n');
const wide = new Set(rows.map((row) => row.replace(/"[^"]*"/g, '').split(',').length));
console.log(`${judge(wide.size === 1 && rows.length === 1 + WITHIN.reduce((sum, kind) => sum + INSIDES[kind].shells.length, 0))} 層の表: ${rows.length}行`);
const deep = WITHIN.map((kind) => depthsCsv(kind).trim().split('\r\n').slice(1).map((row) => Number(row.split(',')[4])));
console.log(`${judge(deep.every((values) => values.every((value, i) => Number.isFinite(value) && (i === 0 || value >= values[i - 1] - 1e-9))))} 深さごとの表: どの天体でも、深いほど圧力が高い(${deep.reduce((sum, values) => sum + values.length, 0)}行)`);
console.log(bad ? `\n合わないもの: ${bad}` : '\nすべて合っている');
process.exit(bad ? 1 : 0);
