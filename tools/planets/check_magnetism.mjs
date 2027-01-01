// src/sky/magnetism.ts と harmonics.ts の磁場の計算を確かめる
//   node check_magnetism.mjs
//  - 別の書き方で計算した値(numpy。式は同じ、プログラムは別)と比べる
//  - 論文や公式ページに書かれている値と比べる
//  - 出る磁力線と入る磁力線の量がつり合うか、磁力線が理論どおりの形になるか
//  - 表とカードに書いてある値(SUMS)が、計算した値と同じか。CSV の列と行がそろっているか
import { build } from 'vite';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url).pathname;
const entry = join(mkdtempSync(join(tmpdir(), 'magnetism-')), 'entry.ts');
writeFileSync(entry, `export * from '${root}src/sky/magnetism.ts'; export * from '${root}src/sky/harmonics.ts'; export { BODIES } from '${root}src/sky/bodies.ts'; export { figureOf } from '${root}src/sky/geodesy.ts';`);
const out = await build({ root, configFile: false, logLevel: 'silent', build: { write: false, minify: false, lib: { entry, formats: ['es'] } } });
const file = entry.replace('.ts', '.mjs');
writeFileSync(file, out[0].output[0].code);
globalThis.fetch = async (url) => new Response(readFileSync(join(root, 'public', String(url).replace(/^\.?\//, '')))); // 係数のファイルは public/ から読む
const {
  BODIES, FIELDED, MAGNETS, SUMS, Harmonics, Tracer, coefficientsCsv, dipPole, fieldsCsv, figureOf, footsteps, gridCsv, groundAt, loadMagnet, magnetismOf, mapOf, polesCsv, seriesCsv, seriesOf,
} = await import(pathToFileURL(file));

let bad = 0;
const judge = (ok) => { if (!ok) bad++; return ok ? '○' : '×'; };
const near = (value, target, allowed) => Math.abs(value - target) <= allowed;
const kinds = Object.keys(MAGNETS);
const at = (year) => Date.UTC(year, 0, 1);
await Promise.all(kinds.map(loadMagnet));
const shapeOf = (kind) => { const { flat, graphic } = figureOf(kind); return { flat, graphic }; };
const fields = Object.fromEntries(kinds.map((kind) => [kind, magnetismOf(kind, at(2027))]));
const maps = Object.fromEntries(kinds.map((kind) => [kind, mapOf(fields[kind].model, shapeOf(kind), kind === 'mars' ? 360 : 180)]));

console.log('別の計算との差(nT)。地球は2027年1月1日');
// [天体, 緯度, 経度, 真上・北・東の向きの成分]
const OTHER = [
  ['mercury', 48.340385481891744, -93.7569737413716, -342.440389, 283.773112, 0.0],
  ['mercury', 35.825871006197424, 145.41004375053365, -180.899299, 275.528689, 0.0],
  ['mercury', -30.32937126865911, 135.43877091933757, 188.261144, 81.986284, 0.0],
  ['earth', -33.17191763050827, -163.2051943366006, 37686.3843, 25093.4768, 8882.4352],
  ['earth', 1.7790527102431672, -68.19472906084984, -8996.6767, 25916.2258, -5721.95253],
  ['earth', 37.739929370993, -65.51884876957838, -41608.3943, 22499.0765, -5888.14958],
  ['mars', -13.817524218748776, -19.872351206359554, -0.217745657, -54.2964025, -70.1690108],
  ['mars', 30.362176671545985, -40.524372968167995, 9.61613108, 14.7655658, 189.344599],
  ['mars', -38.73455557985787, -19.34170693573151, 24.8302743, -27.1908709, 131.982088],
  ['jupiter', 4.1527752863972225, 165.00601043830477, 225380.698, -309112.091, -27936.7586],
  ['jupiter', 0.7421175412685519, 47.186248377611776, 73304.2691, -328280.797, -19398.5541],
  ['jupiter', 44.37781836423273, 43.33875614619524, 786227.989, -696168.541, 56053.0645],
  ['saturn', -6.04107691546007, -56.2182749948183, -4409.28545, -17600.5782, 0.0],
  ['saturn', -21.966824728214963, -170.71513466563385, -10488.3617, -18384.4204, 0.0],
  ['saturn', 32.75364419649549, -122.07061649261263, 13520.8974, -23362.0122, 0.0],
  ['uranus', -39.15759156054807, -102.81739280478118, 27269.2126, -3802.27233, -10142.2308],
  ['uranus', -45.64644367452562, 34.132729168892695, 12246.4868, -7067.71257, -1231.99356],
  ['uranus', 43.88738997704045, -164.9800588876669, -54763.3362, 29140.3678, 50706.6411],
  ['neptune', -40.74076383515772, -133.61087672504593, 6239.89414, 11359.4178, -7857.5433],
  ['neptune', 29.406498649140246, 23.034437592485034, 29234.7796, -25415.1976, 2549.95184],
  ['neptune', 18.87540066110683, -45.76541656575782, 4559.02419, -15110.7081, -4971.86123],
  ['ganymede', 12.65612594644462, 6.774688376568719, -213.408889, 710.521531, -16.2256039],
  ['ganymede', 78.89275290928589, 171.97108670947233, -1424.03549, 93.2077831, 28.861676],
  ['ganymede', -59.21092128185008, -79.06182994905136, 1218.52927, 377.517276, -52.6047864],
];
for (const kind of kinds) {
  const rows = OTHER.filter(([name]) => name === kind);
  const gap = Math.max(...rows.map(([, lat, lon, up, north, east]) => { const r = fields[kind].at({ lat, lon }); return Math.hypot(r.up - up, r.north - north, r.east - east) / r.size; }));
  console.log(`${judge(gap < (kind === 'mars' ? 1e-3 : 1e-6))} ${BODIES[kind].name}: 強さの ${gap.toExponential(1)} 倍`);
}

console.log('\n論文や公式ページの値: 計算 / 書かれている値');
const apart = (a, b) => { // 2点の間の角度(度)
  const [p, q, l] = [a.lat, b.lat, a.lon - b.lon].map((v) => (v * Math.PI) / 180);
  return (Math.acos(Math.min(1, Math.sin(p) * Math.sin(q) + Math.cos(p) * Math.cos(q) * Math.cos(l))) * 180) / Math.PI;
};
const show = (name, value, target, allowed, from, count = 1) => console.log(`${judge(near(value, target, allowed))} ${name}: ${value.toFixed(count)} / ${target}(許すずれ ${allowed}) ${from}`);
const spot = (name, value, target, allowed, from) => console.log(`${judge(apart(value, target) * 111 < allowed)} ${name}: ${value.lat.toFixed(2)}, ${value.lon.toFixed(2)} / ${target.lat}, ${target.lon}(差 ${(apart(value, target) * 111).toFixed(0)} km) ${from}`);
const now = magnetismOf('earth', at(2025));
const noaa = 'NOAA(世界磁気モデル WMM2025)';
spot('地球の北磁極(2025年)', dipPole(now, true), { lat: 85.762, lon: 139.298 }, 15, noaa);
spot('地球の南磁極(2025年)', dipPole(now, false), { lat: -63.851, lon: 135.078 }, 15, noaa);
spot('棒磁石とみなした軸の北の端(2025年)', now.dipole, { lat: 80.85, lon: -72.76 }, 15, noaa);
show('水星の棒磁石のずれ(km、北へ)', fields.mercury.offset.north, 479, 5, 'arXiv 1701.05060');
// 土星の磁気の赤道: 自転の軸から赤道半径の1.05倍の所で、軸から外向きの成分が0になる高さ
const saturn = new Harmonics(fields.saturn.model);
const outward = (y) => { const r = Math.hypot(1.05, y); saturn.row(r, y / r, 1.05 / r); saturn.turn(0); return saturn.up * (1.05 / r) - saturn.north * (y / r); };
let [low, high] = [0, 0.2];
for (let i = 0; i < 50; i++) { const half = (low + high) / 2; if (outward(low) * outward(half) <= 0) high = half; else low = half; }
show('土星の磁気の赤道(赤道半径に対する割合、北へ)', low, 0.0468, 0.0015, 'arXiv 1911.06952', 4);
show('木星の棒磁石の強さ(G。磁気の赤道)', fields.jupiter.dipole.size / 1e5, 4.177, 0.001, 'arXiv 2309.16331', 3);
show('木星の軸の傾き(度)', fields.jupiter.dipole.tilt, 10.25, 0.01, 'arXiv 2309.16331', 2);
show('木星の軸の北の端の経度(西経。度)', 360 - fields.jupiter.dipole.lon, 196.38, 0.01, 'arXiv 2309.16331', 2);
show('天王星の軸の傾き(度)', fields.uranus.dipole.tilt, 59, 1.5, 'arXiv 2511.13946');
show('海王星の軸の傾き(度)', fields.neptune.dipole.tilt, 47, 0.5, 'arXiv 2511.13946');
show('海王星の棒磁石のずれ(赤道半径に対する割合)', fields.neptune.offset.km / BODIES.neptune.equator, 0.485, 0.005, 'arXiv 1910.14022', 3);
show('ガニメデの傾き(度)', fields.ganymede.dipole.tilt, 4, 0.5, 'arXiv 1910.14022');
const ball = mapOf({ ...fields.mars.model, radius: 1 }, { flat: 1, graphic: false }, 180);
show('火星の、半径3393.5 kmの球での平均(nT)', ball.mean, 460, 10, 'PMC8793354', 0);
show('火星の、半径3393.5 kmの球でいちばん強い所(nT)', ball.most.size, 11280, 300, 'PMC8793354', 0);
show('インサイトの着陸地点での、軌道からの予想(nT)', fields.mars.at({ lat: 4.5, lon: 135.62 }).size, 275, 39, 'doi 10.1038/s41561-020-0537-x(236〜314)', 0);

// 大青斑(7.5°S 84.5°W)のまわり15度で、入る磁力線がいちばん強い所
const pit = { lat: 0, lon: 0, up: 0 };
for (let lat = -22.5; lat <= 7.5; lat += 0.5) for (let lon = -99.5; lon <= -69.5; lon += 0.5) { const { up } = fields.jupiter.at({ lat, lon }); if (up < pit.up) Object.assign(pit, { lat, lon, up }); }
console.log(`${judge(apart(pit, { lat: -7.5, lon: -84.5 }) < 1)} 木星の大青斑の位置: ${pit.lat}, ${pit.lon}、真上の向きの成分 ${(pit.up / 1000).toFixed(0)} µT`);

console.log('\n表とカードに書いてある値(平均・最小・最大・磁石としての大きさ・傾き)');
const tight = (value, target) => Math.abs(value - target) <= Math.max(1, 6e-4 * Math.abs(target)); // 有効数字4桁
for (const kind of kinds) {
  const { mean, least, most, moment, tilt, bound } = SUMS[kind];
  const map = maps[kind];
  const field = fields[kind];
  const right = tight(map.mean, mean) && tight(map.least.size, least) && tight(map.most.size, most) && (moment === null || Math.abs(field.moment / moment - 1) < 6e-4) && (tilt === null || Math.abs(field.dipole.tilt - tilt) <= 0.05) && (bound === undefined || field.dipole.tilt < bound);
  console.log(`${judge(right)} ${BODIES[kind].name}: ${[map.mean, map.least.size, map.most.size].map((n) => n.toFixed(0)).join('、')} nT、${field.moment.toExponential(3)} A m²、${field.dipole.tilt.toFixed(2)}°`);
}

console.log('\n磁力線の量: 出る量 ÷ 入る量 - 1、地図の升目と照準の先の値の差(nT)');
for (const kind of kinds) {
  const { up, size, wide, tall } = maps[kind];
  const shape = shapeOf(kind);
  let [gone, come, gap] = [0, 0, 0];
  for (let j = 0; j < tall; j++) {
    const [a, b] = [groundAt(shape, 90 - (j * 180) / tall), groundAt(shape, 90 - ((j + 1) * 180) / tall)];
    const area = (a.x + b.x) * Math.hypot(a.x - b.x, a.y - b.y);
    for (let i = 0; i < wide; i++) {
      const k = j * wide + i;
      if (up[k] > 0) gone += up[k] * area;
      else come -= up[k] * area;
      if (k % 997 === 0) {
        const r = fields[kind].at({ lat: 90 - ((j + 0.5) * 180) / tall, lon: ((i + 0.5) * 360) / wide - 180 });
        gap = Math.max(gap, Math.abs(r.up - up[k]), Math.abs(r.size - size[k]));
      }
    }
  }
  console.log(`${judge(near(gone / come, 1, 2e-4) && gap < 1e-6 * maps[kind].most.size + 1e-3)} ${BODIES[kind].name}: ${(gone / come - 1).toExponential(1)}、${gap.toExponential(1)}`);
}

console.log('\n磁力線の形');
// 棒磁石の磁力線は、磁気の赤道での距離 L と磁気緯度 λ で r = L cos²λ と表される
const shape = { flat: 1, graphic: false };
const bar = { ...fields.ganymede.model, radius: 1 };
const { axis } = fields.ganymede.dipole;
const tracer = new Tracer(bar, shape, 8);
let worst = 0;
const shell = ([x, y, z]) => { const r = Math.hypot(x, y, z); const s = (x * axis[0] + y * axis[1] + z * axis[2]) / r; return r / (1 - s * s); };
for (const foot of footsteps(mapOf(bar, shape, 90), shape, 60, 1)) {
  const { line } = tracer.trace(foot, 1);
  const first = shell(foot);
  for (let i = 0; i < line.length; i += 4) worst = Math.max(worst, Math.abs(shell(line.subarray(i, i + 3)) / first - 1));
}
console.log(`${judge(worst < 0.004)} ガニメデ: 理論の形とのずれ ${(100 * worst).toFixed(3)}%`);
for (const kind of kinds) {
  const { model } = fields[kind];
  const far = kind === 'mars' ? 1.6 : 8;
  const trace = new Tracer(model, shapeOf(kind), far);
  const count = kind === 'mars' ? 40 : 60;
  let [back, land, closed] = [0, 0, true];
  for (const foot of footsteps(maps[kind], shapeOf(kind), count, 1)) {
    const { line, back: home } = trace.trace(foot, 1);
    const end = [...line.subarray(-4)];
    if (home) {
      back++;
      if (end[3] < 0) land++;
    } else closed &&= Math.hypot(end[0], end[1], end[2]) >= far;
  }
  console.log(`${judge(closed && land === back && back > 0)} ${BODIES[kind].name}: ${count}本のうち、地表へ戻る ${back}本(どれも、入る所へ戻る)、遠くへ出ていく ${count - back}本`);
}

const all = kinds.map((kind) => ({ field: fields[kind], map: maps[kind] }));
const tables = [['まとめ', fieldsCsv(all), 1 + FIELDED.length], ['地表の値', gridCsv(fields.earth), 1 + 37 * 72], ['係数', coefficientsCsv(fields.jupiter), 1 + (13 * 16) / 2], ['磁極', polesCsv(), 28], ['東京の移り変わり', seriesCsv({ lat: 35.66, lon: 139.75 }), 28]];
const [first] = seriesOf({ lat: 35.66, lon: 139.75 });
const old = magnetismOf('earth', at(1900)).at({ lat: 35.66, lon: 139.75 });
console.log(`\n${judge(first.year === 1900 && near(first.reading.size, old.size, 1) && near(first.reading.turn, old.turn, 0.01))} 東京の1900年: ${old.size.toFixed(0)} nT、偏角 ${old.turn.toFixed(2)}°`);
console.log(`\n${tables.map(([name, text, count]) => {
  const rows = text.trim().split('\r\n');
  const wide = new Set(rows.map((row) => row.replace(/"[^"]*"/g, '').split(',').length));
  return `${judge(wide.size === 1 && rows.length === count && !/NaN|undefined|Infinity/.test(text))} ${name}の表: ${rows.length}行`;
}).join('\n')}`);
console.log(bad ? `\n合わないもの: ${bad}` : '\nすべて合っている');
process.exitCode = bad ? 1 : 0;
