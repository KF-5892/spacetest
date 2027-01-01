// 季節と日の当たり方の計算(src/sky/seasons.ts)を、発表されている値と比べる。
// 続けて、衛星の食の長さと、それで減る光の式を、衛星と太陽の位置から影の中かどうかを1日に2万回調べて足し合わせた値と比べ、
// 地図の緯度を地面の向きの緯度に直す式を、天体の形の計算(src/sky/geodesy.ts)と比べる
//   node tools/planets/check_daylight.mjs
import { build } from 'vite';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Vector3 } from 'three';

const root = new URL('../../', import.meta.url).pathname;
const folder = mkdtempSync(join(tmpdir(), 'daylight-'));
const entry = join(folder, 'entry.ts');
writeFileSync(entry, ['seasons', 'orbits', 'bodies', 'geodesy'].map((name) => `export * from '${root}src/sky/${name}';`).join('\n'));
const out = await build({ root, configFile: false, logLevel: 'silent', build: { write: false, minify: false, lib: { entry, formats: ['es'] } } });
writeFileSync(join(folder, 'it.mjs'), out[0].output[0].code);
const {
  BODIES, MOONS, PLANETS, dailySun, dayOf, figureOf, halfDay, homeOf, leanOf, lostSun, nearTime, planetAt, poleAt, satelliteAt, shadeOf, slowSun, sunAt, turnTime, uprightOf,
} = await import(pathToFileURL(join(folder, 'it.mjs')));

const DAY = 86400000;
let bad = 0;
const check = (what, value, known, room, unit = '') => {
  const good = Math.abs(value - known) <= room;
  if (!good) bad++;
  console.log(`${good ? '○' : '×'} ${what}: ${Number(value.toPrecision(6))}${unit}(比べる値 ${Number(known.toPrecision(6))}${unit})`);
};
const days = (what, kind, turn, known, room) => { // 節目の日。known に近いもの
  const at = Date.parse(known);
  const date = turnTime(kind, turn, at - 60 * DAY);
  const good = Math.abs(date - at) <= room * DAY;
  if (!good) bad++;
  console.log(`${good ? '○' : '×'} ${what}: ${new Date(date).toISOString().slice(0, 16)}(比べる値 ${known.slice(0, 16)})`);
};
const yearOf = (date) => 1970 + date / (365.2425 * DAY);

// 1. 発表されている値。出典は docs/06_planets.md の5.13
days('地球の春分', 'earth', 0, '2026-03-20T14:46Z', 0.02);
days('地球の夏至', 'earth', 90, '2026-06-21T08:24Z', 0.02);
days('地球の秋分', 'earth', 180, '2026-09-23T00:05Z', 0.02);
days('地球の冬至', 'earth', 270, '2026-12-21T20:50Z', 0.02);
const june = sunAt('earth', turnTime('earth', 90, Date.UTC(2027, 0))), december = sunAt('earth', turnTime('earth', 270, Date.UTC(2027, 0))), march = sunAt('earth', turnTime('earth', 0, Date.UTC(2027, 0)));
check('東京の夏至の昼', (halfDay('earth', june, 35.66) / Math.PI) * 24, 14 + 35 / 60, 1.5 / 60, '時間');
check('東京の冬至の昼', (halfDay('earth', december, 35.66) / Math.PI) * 24, 9 + 45 / 60, 1.5 / 60, '時間');
check('北極の、6月の1日の平均', dailySun(june, 90), 520, 6, ' W/m²');
check('赤道の、3月の1日の平均', dailySun(march, 0), 439, 4, ' W/m²');
const springs = [turnTime('moon', 0, Date.UTC(2003, 5))]; // 月の軸の傾く向きが1回りする、約37年分(18.6年の2倍)
while (springs.length < 40) springs.push(turnTime('moon', 0, springs.at(-1)));
check('月の季節が1回りする日数', (springs.at(-1) - springs[0]) / DAY / 39, 346.6, 0.1, '日');
days('火星の北半球の春分', 'mars', 0, '2026-09-30T08:16Z', 0.05);
days('火星の南半球の春分', 'mars', 180, '2016-07-04T12:00Z', 0.6);
const sols = [0, 1, 2, 3].map((i) => { const from = turnTime('mars', 90 * i, Date.UTC(2026, 8, 1) + i * 100 * DAY); return ((turnTime('mars', (90 * i + 90) % 360, from + DAY) - from) / 3600000) / dayOf('mars'); });
for (const [i, known] of [194, 178, 142, 154].entries()) check(`火星の北半球の${'春夏秋冬'[i]}`, sols[i], known, 1.3, '回(昼と夜)');
check('水星の1日', dayOf('mercury') / 24, 176, 0.1, '日');
check('水星の赤道の、経度0°と90°の光の比', slowSun().at(0, 0) / slowSun().at(0, 90), 2.6, 0.1, '倍');
check('金星の1日(発表されている自転の周期243.0226日と、公転の周期224.701日から)', dayOf('venus') / 24, 1 / (1 / 243.0226 + 1 / 224.701), 0.01, '日');
check('金星の軸の傾き', leanOf('venus', Date.UTC(2020, 0)), 2.6392, 0.005, '°');
check('木星の近日点の季節の角度', sunAt('jupiter', nearTime('jupiter', Date.UTC(2022, 0))).turn, 58, 2, '°');
days('土星の春分', 'saturn', 0, '2009-08-10T12:00Z', 0.6);
days('土星の夏至', 'saturn', 90, '2017-05-24T12:00Z', 0.6);
days('土星の秋分', 'saturn', 180, '2025-05-06T12:00Z', 0.6);
days('タイタンの秋分', 'titan', 180, '2025-04-15T12:00Z', 15);
check('ボイジャー2号が着いたときの、天王星の季節の角度', sunAt('uranus', Date.UTC(1986, 0, 24, 18)).turn, 271.4, 0.05, '°');
days('天王星の春分', 'uranus', 0, '2007-12-07T12:00Z', 0.6);
check('天王星の夏至の年', Math.floor(yearOf(turnTime('uranus', 90, Date.UTC(2010, 0)))), 2030, 0, '年');
check('海王星の、南半球の夏至の年', Math.floor(yearOf(turnTime('neptune', 270, Date.UTC(1970, 0)))), 2005, 0, '年');
check('トリトンで太陽が真上に来る緯度(1989年8月)', sunAt('triton', Date.UTC(1989, 7, 25)).lat, -45, 0.5, '°');
check('トリトンで太陽が真上に来る緯度(2000年)', sunAt('triton', Date.UTC(2000, 6)).lat, -50, 0.5, '°');
check('トリトンで太陽が真上に来る緯度(2022年10月)', sunAt('triton', Date.UTC(2022, 9, 6)).lat, -34.2, 0.05, '°');
check('トリトンの次の春分の年', yearOf(turnTime('triton', 0, Date.UTC(2030, 0))), 2046.5, 0.15, '年');

// 2. 食。影の中の長さ(時間)と、経度10度での1日の平均の光の、減る割合(%)
const STEPS = 20000;
const worst = [0, 0];
let seen = 0;
for (const kind of MOONS) {
  if (kind === 'moon') continue; // 地球の影に入るのは、年に数回なので、入れていない
  const home = homeOf(kind);
  const { equator, polar } = BODIES[home];
  const [way, at, pole] = [new Vector3(), new Vector3(), new Vector3()];
  for (const date of [Date.UTC(2008, 0, 3), Date.UTC(2009, 7, 20), Date.UTC(2017, 5, 1), Date.UTC(2027, 0, 1), Date.UTC(2031, 3, 1), Date.UTC(2046, 6, 10)]) {
    const sun = sunAt(kind, date), half = shadeOf(kind, sun), day = dayOf(kind);
    let dark = 0, lost = 0;
    for (let n = 0; n < STEPS; n++) {
      const t = date + (day * 3600000 * n) / STEPS;
      planetAt(home, t, way).negate().normalize();
      poleAt(home, t, pole);
      for (const it of [satelliteAt(kind, t, at), way]) it.addScaledVector(pole, it.dot(pole) * (equator / polar - 1)); // つぶれた惑星を、軸の向きに伸ばして球にする
      const along = at.dot(way.normalize());
      if (along > 0 || at.lengthSq() - along * along > equator * equator) continue;
      dark++;
      const now = sunAt(kind, t);
      const [a, b, c] = [30, now.lat, now.lon - 10].map((x) => (x * Math.PI) / 180);
      lost += Math.max(0, Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(c)) * now.flux;
    }
    if (!dark && !half) continue;
    seen++;
    const [hours, share] = [(dark / STEPS) * day, (100 * lost) / STEPS / dailySun(sun, 30)];
    const [off, less] = [(half / Math.PI) * day - hours, (100 * lostSun(sun, 30, 10, half)) / dailySun(sun, 30) - share];
    if (Math.abs(off) > 0.3 || Math.abs(less) > 3) { bad++; console.log('×', BODIES[kind].name, new Date(date).getUTCFullYear(), hours, off, share, less); }
    worst[0] = Math.max(worst[0], Math.abs(off));
    worst[1] = Math.max(worst[1], Math.abs(less));
  }
}
console.log(`食: 18の衛星の${seen}回で、影の中の長さの差は最大 ${worst[0].toFixed(2)}時間、減る光の差は最大 ${worst[1].toFixed(1)}ポイント`);

// 3. 緯度の直し方。赤道が丸い天体では同じ値に、細長い衛星では、長い側と短い側の間になる
let [off, widest] = [0, 0];
for (const kind of [...PLANETS, ...MOONS]) for (let lat = -85; lat <= 85; lat += 5) {
  const [up, north] = [new Vector3(), new Vector3()];
  const sides = [0, 90].map((lon) => { figureOf(kind).axes({ lat, lon }, up, north); return (Math.asin(up.y) * 180) / Math.PI; }).sort((a, b) => a - b);
  const mine = uprightOf(kind, lat);
  off = Math.max(off, sides[0] - mine, mine - sides[1], Math.abs(uprightOf(kind, mine, true) - lat));
  widest = Math.max(widest, sides[1] - sides[0]);
}
if (off > 1e-6) bad++;
console.log(`${off > 1e-6 ? '×' : '○'} 緯度の直し方: 外れは最大 ${off.toExponential(1)}°(細長い衛星での、経度による幅は最大 ${widest.toFixed(1)}°)`);
console.log(bad ? `合わない ${bad}件` : '\nすべて合っている');
process.exit(bad ? 1 : 0);
