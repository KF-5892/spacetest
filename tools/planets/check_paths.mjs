// src/sky/geodesy.ts で測った2点の間の距離と方位を、check_paths.py へ渡す形で書き出す
//   node check_paths.mjs <件数> [衛星,衛星,…]   衛星を書くと、惑星の代わりに、それらを調べる
import { build } from 'vite';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url).pathname;
const out = await build({ root, configFile: false, logLevel: 'silent', build: { write: false, minify: false, lib: { entry: { geodesy: `${root}src/sky/geodesy.ts`, bodies: `${root}src/sky/bodies.ts` }, formats: ['es'] } } });
const folder = mkdtempSync(join(tmpdir(), 'geodesy-'));
writeFileSync(join(folder, 'package.json'), '{"type":"module"}');
for (const { fileName, code } of out[0].output) writeFileSync(join(folder, fileName), code);
const { figureOf, Path } = await import(pathToFileURL(join(folder, 'geodesy.js')));
const { BODIES } = await import(pathToFileURL(join(folder, 'bodies.js')));
const count = Number(process.argv[2] ?? 2000);
let seed = 1;
const random = () => { // いつも同じ乱数
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const anywhere = () => ({ lat: (Math.asin(2 * random() - 1) * 180) / Math.PI, lon: 360 * random() - 180 });
const kinds = process.argv[3]?.split(',') ?? ['mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];
process.stdout.write(JSON.stringify(kinds.map((kind) => ({
  kind,
  axes: process.argv[3] && [BODIES[kind].equator, BODIES[kind].across, BODIES[kind].polar],
  graphic: figureOf(kind).graphic,
  rows: Array.from({ length: count }, (_, i) => {
    const from = anywhere();
    // 半分は天体のどこか、残りは約10mから1000kmまでの近く
    const far = 10 ** (6 * random() - 5);
    const to = i % 2 ? anywhere() : { lat: Math.max(-90, Math.min(90, from.lat + far * (random() - 0.5))), lon: from.lon + far * (random() - 0.5) };
    const path = new Path(kind, from, to);
    return { from, to, km: path.km, bearing: path.bearing, middle: path.at(0.5) };
  }),
}))));
