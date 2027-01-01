// src/sky/orbits.ts で計算した位置と自転の向きを、check.py と check_moons.py へ渡す形で書き出す
import { build } from 'vite';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url).pathname;
const out = await build({ root, configFile: false, logLevel: 'silent', build: { write: false, minify: false, lib: { entry: `${root}src/sky/orbits.ts`, formats: ['es'] } } });
const file = join(mkdtempSync(join(tmpdir(), 'orbits-')), 'orbits.mjs');
writeFileSync(file, out[0].output[0].code);
const { planetAt, satelliteAt, poleAt, primeAt } = await import(pathToFileURL(file));
const count = Number(process.argv[2] ?? 200);
const planets = ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];
const moons = ['phobos', 'deimos', 'io', 'europa', 'ganymede', 'callisto', 'mimas', 'enceladus', 'tethys', 'dione', 'rhea', 'titan', 'iapetus', 'miranda', 'ariel', 'umbriel', 'titania', 'oberon', 'triton'];
const rows = Array.from({ length: count }, (_, i) => {
  const date = Date.UTC(1950, 0, 2) + ((Date.UTC(2050, 11, 30) - Date.UTC(1950, 0, 2)) * i) / (count - 1);
  return {
    date,
    at: { ...Object.fromEntries(planets.map((kind) => [kind, planetAt(kind, date).toArray()])), moon: satelliteAt('moon', date).toArray() },
    moons: Object.fromEntries(moons.map((kind) => [kind, [satelliteAt(kind, date), poleAt(kind, date), primeAt(kind, date)].map((v) => v.toArray())])),
    axes: Object.fromEntries([...planets, 'moon'].map((kind) => [kind, [poleAt(kind, date).toArray(), primeAt(kind, date).toArray()]])),
  };
});
process.stdout.write(JSON.stringify(rows));
