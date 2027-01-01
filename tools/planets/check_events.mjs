// src/sky/phenomena.ts が求めた、衛星の経過・影の経過・掩蔽・食の時刻を、check_events.py へ渡す形で書き出す
//   node check_events.mjs <惑星ごとの日数> [惑星] [何番目の日から]   めったに起きない現象は、惑星を1つに絞り、日数を増やして、分けて調べる
import { build } from 'vite';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url).pathname;
const out = await build({ root, configFile: false, logLevel: 'silent', build: { write: false, minify: false, lib: { entry: `${root}src/sky/phenomena.ts`, formats: ['es'] } } });
const file = join(mkdtempSync(join(tmpdir(), 'phenomena-')), 'phenomena.mjs');
writeFileSync(file, out[0].output[0].code);
const { phenomenaOn, WATCHED } = await import(pathToFileURL(file));
const [count, from] = [Number(process.argv[2] ?? 200), Number(process.argv[4] ?? 0)];
const planets = process.argv[3] ? [process.argv[3]] : WATCHED;
const [first, last] = [Date.UTC(1950, 0, 10), Date.UTC(2049, 11, 20)];
const rows = planets.flatMap((planet) => Array.from({ length: count }, (_, i) => {
  const date = first + (last - first) * (((i + from) * 0.6180339887) % 1); // 期間の全体に、かたよりなく散らす
  return phenomenaOn(planet, date).map((found) => ({ planet, ...found }));
}).flat());
process.stdout.write(JSON.stringify(rows));
