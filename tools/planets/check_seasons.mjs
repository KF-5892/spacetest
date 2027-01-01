// 季節と日の当たり方の計算(src/sky/seasons.ts)を、check_seasons.py へ渡す形で書き出す
import { build } from 'vite';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url).pathname;
const out = await build({ root, configFile: false, logLevel: 'silent', build: { write: false, minify: false, lib: { entry: `${root}src/sky/seasons.ts`, formats: ['es'] } } });
const file = join(mkdtempSync(join(tmpdir(), 'seasons-')), 'seasons.mjs');
writeFileSync(file, out[0].output[0].code);
const { Slow, dailySun, dayOf, halfDay, nearTime, sunAt, turnTime, yearMs } = await import(pathToFileURL(file));

const KINDS = ['mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];
const LATS = [-90, -80, -67, -45, -20, 0, 10, 35.7, 50, 70, 85, 90];
const [FROM, TO] = [Date.UTC(1950, 0, 2), Date.UTC(2050, 11, 30)];
const count = Number(process.argv[2] ?? 60);
const result = {};
for (const kind of KINDS) {
  const suns = Array.from({ length: count }, (_, i) => sunAt(kind, FROM + ((TO - FROM) * i) / (count - 1)));
  const turns = [0, 90, 180, 270].map((turn) => {
    const dates = [];
    for (let date = turnTime(kind, turn, FROM); date < TO; date = turnTime(kind, turn, date)) dates.push(date);
    return dates;
  });
  const near = [false, true].map((far) => {
    const dates = [];
    for (let date = nearTime(kind, FROM, far); date < TO; date = nearTime(kind, date + 0.1 * yearMs(kind), far)) dates.push(date);
    return dates;
  });
  result[kind] = {
    day: dayOf(kind), turns, near, lats: LATS,
    suns: suns.map((sun) => ({ ...sun, half: LATS.map((lat) => halfDay(kind, sun, lat)), mean: LATS.map((lat) => dailySun(sun, lat)) })),
  };
}
const slow = new Slow(Date.UTC(2027, 0, 1));
result.slow = LATS.flatMap((lat) => [-180, -135, -90, -60, 0, 30, 90].map((lon) => [lat, lon, slow.at(lat, lon)]));
process.stdout.write(JSON.stringify(result));
