// 星座の境界・惑星の明るさ・月から見た空の向きを、別の天文計算のライブラリ(astronomy-engine)と突き合わせる
//   npm install --no-save astronomy-engine@2.1.19
//   node tools/sky/check.mjs [astronomy-engine のファイル]
import { build } from 'vite';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url).pathname;
const A = createRequire(import.meta.url)(process.argv[2] ?? 'astronomy-engine');
const folder = mkdtempSync(join(tmpdir(), 'sky-'));
const entry = join(folder, 'entry.ts');
writeFileSync(entry, ['stars', 'magnitude', 'horizon', 'orbits', 'almanac', 'bodies'].map((name) => `export * from '${root}src/sky/${name}';`).join('\n'));
const out = await build({ root, configFile: false, logLevel: 'silent', build: { write: false, minify: false, lib: { entry, formats: ['es'] } } });
writeFileSync(join(folder, 'sky.mjs'), out[0].output[0].code);
const { Sky, magnitudeOf, skyOver, sunFrom, standing, equatorial, planetAt, moonAt, poleAt, starName, ALL, BODIES } = await import(pathToFileURL(join(folder, 'sky.mjs')));

const DEG = Math.PI / 180;
const percent = (list, p) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))];
const sky = new Sky(JSON.parse(readFileSync(`${root}public/sky/sky.json`, 'utf8')));
const vector = moonAt(0); // THREE.Vector3 を1つ借りる

// 1. 星の星座。カタログに書かれた星座と、境界から求めた星座
const strays = sky.stars.filter((star) => sky.at(star.way) !== star.home);
console.log(`星座: ${sky.stars.length}個の星のうち、境界から求めた星座がカタログと違うもの ${strays.length}個`, strays.map((s) => `HR${s.id} ${s.mark}${s.home.id}→${sky.at(s.way).id}`).join(' '));
// 2. 空のいろいろな向きでの星座
let wrong = 0;
const COUNT = 20000;
for (let i = 0; i < COUNT; i++) { // 球の上にほぼ均等に並べる
  const [ra, dec] = [(i * 137.50776405) % 360, Math.asin(1 - (2 * (i + 0.5)) / COUNT) / DEG];
  if (sky.at(equatorial(ra * DEG, dec * DEG, vector)).id !== A.Constellation(ra / 15, dec).symbol) wrong++;
}
console.log(`星座: 空の${COUNT}か所のうち、astronomy-engine と違う所 ${wrong}`);

// 3. 地球から見た惑星の明るさ
for (const [kind, body] of [['mercury', 'Mercury'], ['venus', 'Venus'], ['mars', 'Mars'], ['jupiter', 'Jupiter'], ['saturn', 'Saturn'], ['uranus', 'Uranus'], ['neptune', 'Neptune']]) {
  const off = [];
  for (let i = 0; i < 400; i++) {
    const date = Date.UTC(2001, 0, 1) + i * 45 * 86400000;
    off.push(Math.abs(magnitudeOf(kind, planetAt('earth', date), planetAt(kind, date), date) - A.Illumination(body, new Date(date)).mag));
  }
  console.log(`明るさ ${kind}: astronomy-engine との差 まん中 ${percent(off, 0.5).toFixed(2)}等、95% ${percent(off, 0.95).toFixed(2)}等、最大 ${Math.max(...off).toFixed(2)}等`);
}
// 論文に書かれている値
const mercury = (text) => magnitudeOf('mercury', planetAt('earth', Date.parse(text)), planetAt('mercury', Date.parse(text)), Date.parse(text)).toFixed(2);
console.log('水星: いちばん明るい 2006-05-19 に −2.48 →', mercury('2006-05-19T12:00Z'), '、いちばん暗い 2029-05-13 に +7.25 →', mercury('2029-05-13T12:00Z'));
let brightest = [99, 0];
for (let t = Date.UTC(2000, 0, 1); t < Date.UTC(2050, 0, 1); t += 86400000) {
  const m = magnitudeOf('earth', planetAt('mars', t), planetAt('earth', t), t);
  if (m < brightest[0]) brightest = [m, t];
}
console.log('火星から見た地球: いちばん明るいとき −2.55 →', brightest[0].toFixed(2), new Date(brightest[1]).toISOString().slice(0, 10));

// 4. 惑星を比べる表の「天の北極に近い星」(3.5等まで)
for (const kind of ALL) {
  const pole = poleAt(kind, Date.UTC(2027, 0, 1));
  const [off, star] = sky.stars.filter(({ magnitude, fickle }) => magnitude < 3.5 && !fickle).map((one) => [one.way.angleTo(pole) / DEG, one]).sort((a, b) => a[0] - b[0])[0];
  const text = `${starName(star)} ${off.toFixed(1)}°`;
  console.log(`天の北極 ${BODIES[kind].name}: ${sky.at(pole).name}、${text}${text === BODIES[kind].star ? '' : ` ← 表では ${BODIES[kind].star}`}`);
}

// 5. 月と水星の地表の空。太陽の向き(写真との差)と、地球の向き(月の首振りまで)
for (const id of ['apollo17', 'hadley', 'tycho', 'shackleton', 'caloris', 'rachmaninoff', 'enterprise']) {
  const { body, centre: [lat, lon], sun: [azimuth, height] } = JSON.parse(readFileSync(`${root}public/planets/sites/${id}/site.json`, 'utf8'));
  const sun = moonAt(0).set(Math.sin(azimuth * DEG) * Math.cos(height * DEG), Math.sin(height * DEG), -Math.cos(azimuth * DEG) * Math.cos(height * DEG));
  const still = skyOver(body, { lat, lon }, sun);
  const started = performance.now();
  still.set(Date.UTC(2027, 0, 1));
  const spent = performance.now() - started;
  const off = sunFrom(body, still.date).applyQuaternion(standing(body, { lat, lon }, still.date)).angleTo(sun) / DEG;
  const exact = sunFrom(body, still.date).applyQuaternion(still.turn).angleTo(sun) / DEG;
  const pole = poleAt(body, still.date).applyQuaternion(still.turn);
  let text = `${id}: ${new Date(still.date).toISOString().slice(0, 16)}、写真との差 ${off.toFixed(2)}°(合わせた後 ${exact.toFixed(3)}°)、天の北極の高さ ${(Math.asin(pole.y) / DEG).toFixed(1)}°(緯度 ${lat}°)、${spent.toFixed(0)} ms`;
  if (body === 'moon') {
    const earth = moonAt(still.date).negate().normalize().applyQuaternion(standing(body, { lat, lon }, still.date));
    const { elat, elon } = A.Libration(new Date(still.date)); // 月の上で、地球が真上に見える所
    const expect = [Math.cos(elat * DEG) * Math.sin((elon - lon) * DEG), Math.sin(lat * DEG) * Math.sin(elat * DEG) + Math.cos(lat * DEG) * Math.cos(elat * DEG) * Math.cos((elon - lon) * DEG),
      -(Math.cos(lat * DEG) * Math.sin(elat * DEG) - Math.sin(lat * DEG) * Math.cos(elat * DEG) * Math.cos((elon - lon) * DEG))];
    text += `、地球の高さ ${(Math.asin(earth.y) / DEG).toFixed(1)}°(astronomy-engine との差 ${(earth.angleTo(moonAt(0).set(...expect)) / DEG).toFixed(2)}°)`;
  }
  console.log(text);
}
