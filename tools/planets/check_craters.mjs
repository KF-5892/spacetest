// クレーターを数えて年齢を求める計算(src/sky/craters.ts)と、数える区画(src/sky/patches.ts、public/planets/count)を確かめる
//   node check_craters.mjs
//  - 年齢と幅が、研究で使われている道具 Craterstats 3.7.1 の答え、論文と地質図の表に合うか
//  - 図の上の位置と面積が、天体の丸い面の上の位置と面積に合うか
//  - 区画が、名前の土地の中にあるか。写真の大きさと場所が、写真を作る道具(patches.py)と同じか
//  - 見本の印が、枠と書き方に合うか。見本の印で求まる年齢
import { build } from 'vite';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const root = new URL('../../', import.meta.url).pathname;
const entry = join(mkdtempSync(join(tmpdir(), 'craters-')), 'entry.ts');
writeFileSync(entry, `export * from '${root}src/sky/craters.ts'; export * from '${root}src/sky/patches.ts'; export { SHEETS } from '${root}src/sky/strata.ts'; export { TALL, WIDE } from '${root}src/sky/rocks.ts';`);
const out = await build({ root, configFile: false, logLevel: 'silent', build: { write: false, minify: false, lib: { entry, formats: ['es'] }, rollupOptions: { output: { codeSplitting: false } } } });
const file = entry.replace('.ts', '.mjs');
writeFileSync(file, out[0].output[0].code);
const { MARGIN, MODELS, PATCHES, RADII, SHEETS, SOURCES, TALL, UNIT_DENSITIES, UNIT_SIZES, WIDE, ageOf, ageWords, areaFrom, eraAt, estimate, freeArea, madeBy, matchUp, spotOn } = await import(pathToFileURL(file));

let bad = 0;
const judge = (ok) => { if (!ok) bad++; return ok ? '○' : '×'; };
const percent = (part) => `${(100 * part).toFixed(2)}%`;

// ---- Craterstats の答え。[面積 km², 直径 km 以上, 個数] ごとの「中央値 幅の下 幅の上」(10億年)。0個のときは、95%の確からしさの上限
const CASES = [[1e4, 1, 0], [1e4, 1, 1], [1e4, 1, 3], [1e4, 1, 14], [1e4, 1, 66], [4e4, 2, 22], [4e4, 5, 26], [4e4, 16, 9], [25e4, 10, 19], [25e4, 20, 28], [25e4, 20, 37], [25e4, 30, 25], [1e6, 20, 300]];
const THEIRS = [
  ['moon', 0, '0.3573/0.2002 0.08447 0.3936/0.438 0.2488 0.7059/1.75 1.332 2.246/3.597 3.564 3.627/3.536 3.459 3.593/3.959 3.928 3.988/4.029 3.977 4.074/3.759 3.715 3.797/3.959 3.929 3.987/4.001 3.976 4.025/4.04 4.009 4.069/4.105 4.096 4.113'],
  ['moon', 1, '0.3909/0.219 0.09241 0.4306/0.4792 0.2722 0.7723/1.914 1.458 2.455/3.597 3.565 3.625/3.538 3.468 3.592/3.959 3.927 3.988/4.03 3.977 4.076/3.756 3.712 3.795/3.959 3.928 3.987/4.002 3.976 4.026/4.041 4.01 4.07/4.107 4.099 4.116'],
  ['mercury', 0, '0.3113/0.1744 0.07358 0.3428/0.3815 0.2167 0.6149/1.524 1.161 1.957/3.56 3.522 3.593/3.518 3.435 3.578/3.973 3.942 4.002/4.042 3.991 4.087/3.782 3.739 3.82/3.967 3.937 3.995/4.009 3.983 4.033/4.034 4.003 4.063/4.112 4.104 4.121'],
  ['mercury', 1, '0.002604/0.001459 0.0006155 0.002868/0.003192 0.001813 0.005144/0.01275 0.009709 0.01637/0.05795 0.05114 0.06533/0.08977 0.07223 0.1099/3.327 2.738 3.556/3.783 3.751 3.809/2.292 1.814 2.848/3.747 3.726 3.765/3.774 3.758 3.788/3.802 3.785 3.818/3.832 3.828 3.837'],
  ['mars', 0, '0.6143/0.3441 0.1452 0.6765/0.7529 0.4276 1.213/2.956 2.29 3.299/3.714 3.689 3.737/3.593 3.532 3.642/3.916 3.884 3.946/3.97 3.918 4.017/3.676 3.624 3.719/3.909 3.878 3.937/3.952 3.926 3.976/4.014 3.983 4.043/4.057 4.048 4.065'],
  ['mars', 1, '0.5128/0.2873 0.1212 0.5648/0.6285 0.357 1.013/2.509 1.912 3.092/3.68 3.653 3.705/3.295 3.01 3.42/3.815 3.78 3.846/3.992 3.94 4.038/3.646 3.589 3.692/3.941 3.911 3.969/3.983 3.957 4.007/4.043 4.012 4.071/4.087 4.079 4.096'],
];
console.log('研究用の道具 Craterstats 3.7.1 の答えとの、いちばん大きな差');
for (const [at, i, text] of THEIRS) {
  const theirs = text.split('/').map((one) => one.split(' ').map(Number));
  const worst = Math.max(...CASES.flatMap(([area, d, count], n) => {
    const { mid, low, high } = estimate(MODELS[at][i], count, area, d);
    return (count ? [mid, low, high] : [high]).map((mine, j) => Math.abs(mine / theirs[n][j] - 1));
  }));
  console.log(`${judge(theirs.length === CASES.length && worst < 2e-3)} ${at} ${MODELS[at][i].name}: ${CASES.length}通りで ${percent(worst)}`);
}

// ---- 火星の時代の境(SIM 3292 の表1)。[直径, 100万 km² あたりの個数, Hartmann の式の年齢, Neukum の式の年齢]
const EDGES = [[1, 160, 0.274, 0.328], [1, 600, 1.03, 1.23], [1, 2100, 3.24, 3.37], [5, 125, 3.39, 3.61], [5, 200, 3.56, 3.71], [16, 100, 3.85, 3.83], [16, 200, 3.96, 3.94]];
const off = (model, column) => Math.max(...EDGES.map((edge) => Math.abs(ageOf(MODELS.mars[model], edge[1] * 1e-6, edge[0]) / edge[column] - 1)));
console.log(`\n${judge(off(1, 2) < 0.01 && off(0, 3) < 0.01)} 火星の時代の境7つ(地質図の表1)との差: Neukum の式 ${percent(off(0, 3))}、Hartmann の式 ${percent(off(1, 2))}`);

// ---- Werner ほか 2023 の式を決めた、着陸地の密度と岩の年齢(同じ論文の表A1)。[所, 100万 km² あたり、1 km 以上, 誤差, 岩の年齢(100万年)]
const SITES = [['嫦娥5号', 1440, 120, 2030], ['アポロ12号', 2340, 50, 3242], ['アポロ15号', 2230, 120, 3281], ['ルナ24号', 2540, 80, 3328], ['ルナ16号', 2460, 90, 3382], ['アポロ11号', 3320, 140, 3578], ['アポロ17号', 4730, 700, 3753], ['アポロ14号', 9860, 800, 3922]];
const ratios = SITES.map(([, many, , age]) => (1e6 * madeBy(MODELS.moon[2], age / 1000, 1)) / many);
console.log(`${judge(ratios.every((ratio) => Math.abs(ratio - 1) < 0.15))} Werner ほか 2023 の式の密度 ÷ 着陸地で数えた密度: ${SITES.map(([name], i) => `${name} ${ratios[i].toFixed(2)}`).join('、')}`);

// ---- 図の上の位置と、面積。位置は、別の式(緯度と経度から、図の上の位置へ)で戻して比べる。面積は、丸い面の上の小さな四角形から求める
const RAD = Math.PI / 180;
const onSheet = ({ at, lat, lon }, spot) => { // ランベルト正積方位図法の、順方向の式
  const [a, b, c] = [spot.lat * RAD, lat * RAD, (spot.lon - lon) * RAD];
  const k = Math.sqrt(2 / (1 + Math.sin(b) * Math.sin(a) + Math.cos(b) * Math.cos(a) * Math.cos(c))) * RADII[at];
  return [k * Math.cos(a) * Math.sin(c), k * (Math.cos(b) * Math.sin(a) - Math.sin(b) * Math.cos(a) * Math.cos(c))];
};
const toward = ({ lat, lon }) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)];
const minus = (a, b) => a.map((v, i) => v - b[i]);
const cross = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d];
let [away, swell] = [0, 0];
const AREAS = [...PATCHES, ...[['moon', -89, 10], ['moon', 26, 4], ['mercury', -31, -88], ['mercury', 89.9, 0], ['mars', 85, 30], ['mars', -15, 179.9]].map(([at, lat, lon]) => freeArea(at, lat, lon, 1000))];
for (const area of AREAS) for (let i = 0; i < 400; i++) {
  const [x, y] = [((i % 20) / 19 - 0.5) * area.side, (Math.floor(i / 20) / 19 - 0.5) * area.side];
  const [a, b] = onSheet(area, spotOn(area, x, y));
  away = Math.max(away, Math.hypot(a - x, b - y));
  const e = area.side / 400;
  const [p, q, r, s] = [[-e, -e], [e, -e], [e, e], [-e, e]].map(([dx, dy]) => toward(spotOn(area, x + dx, y + dy)));
  const real = (Math.hypot(...cross(minus(r, p), minus(s, q))) / 2) * RADII[area.at] ** 2;
  swell = Math.max(swell, Math.abs(real / (4 * e * e) - 1));
}
console.log(`\n${judge(away < 1e-3 && swell < 1e-4)} 図の上の位置のずれ: 最大 ${(1e3 * away).toFixed(3)}m、面積の比のずれ: 最大 ${(100 * swell).toFixed(4)}%(${AREAS.length}か所、各400点)`);

// ---- 区画
const tool = Object.fromEntries([...readFileSync(`${root}tools/planets/patches.py`, 'utf8').matchAll(/^ {4}'(\w+)': \('(\w+)', \w+, \((-?[\d.]+), (-?[\d.]+)\), (\d+), (\d+)\)/gm)].map(([, id, at, ...rest]) => [id, [at, ...rest.map(Number)]]));
const sizeOf = (path) => { // WebP の幅と高さ
  const b = readFileSync(path);
  const kind = b.toString('latin1', 12, 16);
  return kind === 'VP8 ' ? [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff] : kind === 'VP8X' ? [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)] : [1 + (b.readUInt32LE(21) & 0x3fff), 1 + ((b.readUInt32LE(21) >> 14) & 0x3fff)];
};
const marks = JSON.parse(readFileSync(`${root}public/planets/count/examples.json`, 'utf8'));
const grid = inflateRawSync(readFileSync(`${root}public/planets/mars-geology.bin`));
const number = (words) => Number(words.replaceAll(',', ''));
console.log(`\n${judge(Object.keys(marks).join() === PATCHES.map(({ id }) => id).join() && Object.keys(tool).join() === Object.keys(marks).join())} 区画は${PATCHES.length}つ。並びは、patches.ts・patches.py・examples.json で同じ`);
for (const patch of PATCHES) {
  const { id, at, latin, lat, lon, side, px, sizes, relief, known } = patch;
  const folder = `${root}public/planets/count/${id}`;
  const pictures = [['', px], ...(relief ? [['-relief', Math.min(px, 1400)]] : [])].every(([tail, wide]) => sizeOf(`${folder}${tail}.webp`).every((size) => size === wide)) && existsSync(`${folder}-relief.webp`) === relief;
  const same = tool[id].join() === [at, lat, lon, side, px].join();
  // 名前の土地の中にあるか。地名の中心からの距離と、広さの半分を比べる
  const place = latin && JSON.parse(readFileSync(`${root}public/planets/${at}-names.json`, 'utf8')).find(([name]) => name === latin);
  const far = place ? Math.acos(toward(patch).reduce((sum, v, i) => sum + v * toward({ lat: place[1], lon: place[2] })[i], 0)) * RADII[at] : 0;
  const inside = !latin || (place && far < place[3] / 2);
  // 公表されている値の、文と図の数が同じか。出典があるか
  const firm = known.every(({ text, from, dot, age }) => from in SOURCES && (!dot || id === 'farside' || number(text.split(' ')[0]) === dot[1]) && (!age || age[0] < age[1]));
  // 見本の印
  const mine = marks[id];
  const half = side * (0.5 + MARGIN);
  const neat = mine.every(([x, y, d, skip], i) => Math.abs(x) < half && Math.abs(y) < half && d >= 0.7 * sizes[0] && (skip === undefined || skip === 1 || skip === 2) && (i === 0 || mine[i - 1][2] >= d));
  const alone = mine.every((one, i) => mine.every((other, j) => i >= j || Math.hypot(one[0] - other[0], one[1] - other[1]) > 0.15 * Math.max(one[2], other[2]) || Math.abs(Math.log(one[2] / other[2])) > 0.3));
  const all = matchUp(mine, mine, sizes[0]);
  const again = areaFrom(id);
  console.log(`${judge(pictures && same && inside && firm && neat && alone && !all.lost.length && !all.extra && again.side === side)} ${id}: 写真${px}画素、1画素 ${(side * (1 + 2 * MARGIN) * 1000 / px).toFixed(0)}m、いちばん小さい物 ${(sizes[0] / (side * (1 + 2 * MARGIN) / px)).toFixed(0)}画素${place ? `、${place[5] ?? latin}の中心から${Math.round(far).toLocaleString('ja-JP')}km(広さの半分 ${Math.round(place[3] / 2).toLocaleString('ja-JP')}km)` : ''}、印${mine.length}個`);
  const count = (d, buried) => mine.filter(([x, y, size, skip]) => size >= d && Math.max(Math.abs(x), Math.abs(y)) <= side / 2 && (!skip || (buried && skip === 2))).length;
  for (const d of sizes) console.log(`     ${d} km 以上 ${count(d)}個、100万 km² あたり ${Math.round((1e6 * count(d)) / side ** 2).toLocaleString('ja-JP')}: ${MODELS[at].map((model) => { const age = estimate(model, count(d), side ** 2, d); return `${ageWords(age).join(' ')}${eraAt(at, model, age.mid ?? age.high) ? ` ${eraAt(at, model, age.mid ?? age.high)}` : ''}`; }).join(' ┆ ')}`);
  if (at !== 'mars') continue;
  // 火星の地質図の、区画の中でいちばん広い単元と、その平均の密度
  const share = {};
  for (let i = 0; i < 1600; i++) {
    const spot = spotOn(patch, (((i % 40) + 0.5) / 40 - 0.5) * side, ((Math.floor(i / 40) + 0.5) / 40 - 0.5) * side);
    const code = SHEETS.mars.units[grid[Math.floor(((90 - spot.lat) / 180) * TALL) * WIDE + (Math.floor(((spot.lon + 180) / 360) * WIDE) % WIDE)] - 1].code;
    share[code] = (share[code] ?? 0) + 1 / 1600;
  }
  const [[code, part]] = Object.entries(share).sort((a, b) => b[1] - a[1]);
  const averages = known.filter(({ what }) => what.startsWith('同じ単元の平均'));
  console.log(`   ${judge(averages.every(({ dot: [d, many] }) => Math.round(UNIT_DENSITIES[code][UNIT_SIZES.indexOf(d)]) === many))} 地質図の単元 ${code} が${Math.round(100 * part)}%。同じ単元の平均は、表3の値と同じ(${averages.length}つ)`);
}

// ---- 画面の説明に書いた数
const grow = (...sizes) => Object.values(MODELS).flat().filter(({ name }) => sizes[0] > 1 || !name.startsWith('Le Feuvre')).flatMap((model) => sizes.map((d) => 100 * (model.sizes(d / 1.1) / model.sizes(d) - 1))); // 水星の区画では、1 km の物は数えない
const [small, large] = [grow(1), grow(10, 20, 30)].map((each) => [Math.min(...each), Math.max(...each)]);
console.log(`\n${judge(small[0] > 34 && small[1] < 45 && large[0] > 10 && large[1] < 25)} 直径を1割大きく測ると、数は、1 km 以上で ${small.map(Math.round).join('〜')}%、10〜30 km 以上で ${large.map(Math.round).join('〜')}% 増える`);
const listed = SHEETS.mars.units.map(({ code }) => code);
console.log(`${judge(Object.entries(UNIT_DENSITIES).every(([code, each]) => listed.includes(code) && each.length === UNIT_SIZES.length && each.every((many, i) => Number.isFinite(many) && (i === 0 || many <= each[i - 1]))))} 火星の単元ごとの密度: ${Object.keys(UNIT_DENSITIES).length}単元`);
console.log(bad ? `\n合わない所が${bad}つある` : '\nすべて合っている');
process.exit(bad ? 1 : 0);
