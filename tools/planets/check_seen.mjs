// src/sky/seen.ts と nights.ts が求めた、惑星と月の現象の日時、場所ごとの高さ・方位・出入りの時刻と、
// src/ui/skyball.ts が求めた円盤の向きを、check_seen.py へ渡す形で書き出す
//   node check_seen.mjs <始めの年> <終わりの年> <出入りを調べる日の数>
import { build } from 'vite';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url).pathname;
const box = mkdtempSync(join(tmpdir(), 'seen-'));
const load = async (name) => {
  const out = await build({ root, configFile: false, logLevel: 'silent', build: { write: false, minify: false, lib: { entry: `${root}src/${name}.ts`, formats: ['es'] } } });
  const file = join(box, `${name.replace('/', '-')}.mjs`);
  writeFileSync(file, out[0].output[0].code);
  return import(pathToFileURL(file));
};
const { SEEN, PLACES, Ground, eventsOf, apparent, sizeOf, litOf, openOf } = await load('sky/seen');
const { Sweep } = await load('sky/nights');
const { poseOf } = await load('ui/skyball');
const DAY = 86400000;
const [first, last] = process.argv.slice(2, 4).map((year) => Date.UTC(Number(year), 0, 2));
const count = Number(process.argv[4] ?? 100);
const events = Object.fromEntries(SEEN.map((kind) => [kind, eventsOf(kind, first, last)]));
// 期間と場所の全体に、かたよりなく散らした日で、出入りと、適当な時刻の高さと方位を調べる
const nights = Array.from({ length: count }, (_, i) => {
  const noon = Math.floor((first + (last - first) * ((i * 0.6180339887) % 1)) / DAY) * DAY + 3 * 3600000;
  const place = PLACES[i % PLACES.length];
  const ground = new Ground(place, noon);
  const date = noon + DAY * ((i * 0.7548776662) % 1);
  return {
    noon, date, place,
    bodies: Object.fromEntries(['sun', ...SEEN].map((kind) => [kind, {
      ...new Sweep(kind, place, noon, noon + DAY).passage(noon), see: ground.see(kind, date).high, turn: ground.see(kind, date).turn, far: apparent(kind, date).far,
      ...(kind === 'sun' ? {} : { lit: litOf(kind, date), size: sizeOf(kind, apparent(kind, date).far) }), ...(kind === 'saturn' ? { open: openOf(date) } : {}),
    }])),
  };
});
// 円盤の真ん中の緯度・経度と、北極の向き
const poses = Array.from({ length: 20 }, (_, i) => first + Math.floor(((last - first) * (i + 0.37)) / 20 / DAY) * DAY + i * 5 * 3600000)
  .flatMap((date) => SEEN.map((kind) => { const { lat, lon, tilt } = poseOf(kind, date); return { kind, date, lat, lon, tilt }; }));
process.stdout.write(JSON.stringify({ first, last, events, nights, poses }));
