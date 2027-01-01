// 地質図の番号の升目(public/planets/*-geology.bin)と、単元の表(src/sky/strata.ts)、地面の年齢(src/sky/ages.ts)を確かめる
//   node check_geology.mjs
//  - 単元の順番が、升目を作った道具(geology.py)と同じか。割合の表が、升目から数えた値と合うか
//  - 説明書に書かれている割合と合うか。よく知られた場所が、そこにあるはずの単元になっているか
//  - クレーターの単元の真ん中が、国際天文学連合の地名の中心(public/planets/*-names.json)と合うか
//  - 時代の順番、年代の文、色、CSV が、そろっているか
import { build } from 'vite';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const root = new URL('../../', import.meta.url).pathname;
const entry = join(mkdtempSync(join(tmpdir(), 'geology-')), 'entry.ts');
writeFileSync(entry, `export * from '${root}src/sky/strata.ts'; export * from '${root}src/sky/rocks.ts'; export { BODIES } from '${root}src/sky/bodies.ts';`);
const out = await build({ root, configFile: false, logLevel: 'silent', build: { write: false, minify: false, lib: { entry, formats: ['es'] }, rollupOptions: { output: { codeSplitting: false } } } });
const file = entry.replace('.ts', '.mjs');
writeFileSync(file, out[0].output[0].code);
const all = await import(pathToFileURL(file));
const { AGES, AGE_SOURCES, BODIES, ROCKY, SHEETS, TALL, WIDE, ageText, agesCsv, agesOf, areaOf, colorOf, coverOf, eraText, keyedOf, lackOf, periods, periodsCsv, startText, storyOf, unitsCsv } = all;

let bad = 0;
const judge = (ok) => { if (!ok) bad++; return ok ? '○' : '×'; };

// ---- 順番と割合
const tool = readFileSync(`${root}tools/planets/geology.py`, 'utf8');
const listed = {};
for (const [, body, text] of tool.slice(tool.indexOf('UNITS = {'), tool.indexOf('# 水星は、図幅ごとに')).matchAll(/'(\w+)': ((?:'[^']*'\s*)+),/g)) listed[body] = text.replace(/['\n]/g, ' ').trim().split(/\s+/);
const grids = {};
for (const body of ROCKY) {
  const sheet = SHEETS[body];
  const grid = (grids[body] = new Uint8Array(inflateRawSync(readFileSync(`${root}public/planets/${body}-geology.bin`))));
  const count = new Float64Array(256);
  let whole = 0;
  for (let y = 0; y < TALL; y++) {
    const weight = Math.cos(((y + 0.5) / TALL - 0.5) * Math.PI);
    whole += weight * WIDE;
    for (let x = 0; x < WIDE; x++) count[grid[y * WIDE + x]] += weight;
  }
  const codes = sheet.units.map(({ code }) => code);
  const share = codes.map((_, i) => (100 * count[i + 1]) / whole);
  const off = Math.max(...share.map((value, i) => Math.abs(value - sheet.units[i].area)));
  const stray = count.slice(codes.length + 1).some((value) => value);
  const same = codes.join() === listed[body]?.join();
  const unique = new Set(codes).size === codes.length && new Set(sheet.units.map(({ name }) => name)).size === codes.length;
  console.log(`${judge(grid.length === WIDE * TALL && same && !stray && off < 0.0051 && unique)} ${BODIES[body].name}: ${codes.length}単元、順番${same ? '同じ' : '違う'}、割合の差は最大${off.toFixed(3)}%、地質図のある所 ${coverOf(sheet).toFixed(1)}%、番号のない所 ${((100 * count[0]) / whole).toFixed(1)}%`);
}

// ---- 説明書に書かれている割合(%)
const sum = (body, test) => areaOf(SHEETS[body].units.filter(test));
const km = (area) => (100 * area) / 144.37; // 火星の全表面は、1億4,437万 km²(平均の半径 3,389.5 km から)
console.log('\n割合(%): 升目 / 説明書');
for (const [what, value, target, allowed] of [
  ['火星の高地の単元(SIM 3292 の説明)', sum('mars', ({ origin }) => origin === 'high'), 44, 1],
  ['火星の火山の単元', sum('mars', ({ origin }) => origin === 'lava'), 22, 1],
  ['火星の Aa(同じ、表3)', sum('mars', ({ code }) => code === 'Aa'), km(0.99), 0.03],
  ['火星の AHtu', sum('mars', ({ code }) => code === 'AHtu'), km(2.23), 0.05],
  ['火星の lHt', sum('mars', ({ code }) => code === 'lHt'), km(2.4), 0.08],
  ['火星の Hto', sum('mars', ({ code }) => code === 'Hto'), km(1.35), 0.08],
  ['エウロパの平原(SIM 3513 の表2)', sum('europa', ({ code }) => code === 'pr'), 53, 1.5],
  ['エウロパのカオス(微小な分2%を除く)', sum('europa', ({ origin }) => origin === 'mix'), 40, 1.5],
  ['エウロパの帯', sum('europa', ({ code }) => code === 'b'), 3.5, 0.3],
  ['エウロパのクレーター', sum('europa', ({ origin }) => origin === 'crater'), 1.5, 0.3],
  ['ガニメデの暗い土地(SIM 3237 の説明)', sum('ganymede', ({ origin }) => origin === 'high'), 35, 3],
]) console.log(`${judge(Math.abs(value - target) <= allowed)} ${what}: ${value.toFixed(2)} / ${target.toFixed(2)}`);

// ---- よく知られた場所。[天体, 場所, 緯度, 東経, 単元]
const PLACES = [
  ['moon', '静かの海', 8.5, 31.4, 'Im2'], ['moon', 'コペルニクス', 9.62, -20.08, 'Cc'], ['moon', 'ティコ', -43.31, -11.36, 'Cc'], ['moon', '東の海のまん中', -19.4, -92.8, 'Im2'],
  ['moon', 'アポロ11号', 0.674, 23.473, 'Im2'], ['moon', 'アポロ14号(フラ・マウロ層)', -3.6453, -17.4714, 'Iif'], ['moon', 'アポロ16号(ケイリー平原)', -8.973, 15.5002, 'Ip'], ['moon', '嫦娥5号(若い溶岩)', 43.0576, -51.9161, 'Em'], ['moon', 'アリスタルコス高原', 25, -50, 'EIp'],
  ['mars', 'オリンポス山', 18.65, -133.8, 'Ave'], ['mars', 'ゲール・クレーター', -4.59, 137.44, 'AHi'], ['mars', 'メリディアニ高原(オポチュニティ)', -1.95, -5.53, 'HNhu'], ['mars', 'マーズ・パスファインダー(Hto の標準の場所)', 19.33, -33.55, 'Hto'], ['mars', 'バイキング2号', 47.64, 134.28, 'lHl'], ['mars', 'インサイト', 4.5, 135.62, 'eHt'], ['mars', '北極', 88, 0, 'lApc'], ['mars', 'ヘラス平原の底', -42, 62, 'lHb'], ['mars', '大シルチス高原', 9, 67, 'eHv'],
  ['mercury', 'カロリス盆地の底', 30.5, 175, 'cfp'], ['mercury', 'com の標準の場所', -2.5, -170, 'com'], ['mercury', 'co の標準の場所', 25, -170, 'co'], ['mercury', 'カロリス盆地の裏側', -30, -20, 'hl'], ['mercury', 'トルストイ盆地の底', -16.4, -164.5, 'ps'],
  ['io', 'ロキ・パテラ', 13, 51.2, 'Pbw'], ['io', 'プロメテウス', -1.5, -153.9, 'Fd'], ['io', 'イナコスの丘(最大の火山のドーム)', -15.9, 11.1, 'Tb'], ['io', 'エウボイア山地', -48.9, 21.7, 'Mu'],
  ['europa', 'プイス', -25.2, 88.6, 'c'], ['europa', 'コナマラ・カオス', 9.7, 87.3, 'chl'], ['europa', 'chl の標準の場所', -1, 105, 'chl'], ['europa', 'chm の標準の場所', -23, -84, 'chm'], ['europa', 'chh の標準の場所', 10, -70, 'chh'], ['europa', 'pr の標準の場所', -32, 143, 'pr'], ['europa', 'chM の標準の場所', -46, 67, 'chM'],
  ['ganymede', 'ガリレオ地域', 35.6, -137.6, 'dc'], ['ganymede', 'ギルガメシュ', -62.8, -125, 'bi'], ['ganymede', 'オシリス(明るい筋)', -38, -166.4, 'c3'], ['ganymede', 'ニコルソン地域', -20, 5, 'dc'],
];
const unitAt = (body, lat, lon) => SHEETS[body].units[grids[body][Math.floor(((90 - lat) / 180) * TALL) * WIDE + (Math.floor(((lon + 180) / 360) * WIDE) % WIDE)] - 1];
const wrong = PLACES.filter(([body, , lat, lon, code]) => unitAt(body, lat, lon)?.code !== code);
console.log(`\n${judge(!wrong.length)} よく知られた場所: ${PLACES.length - wrong.length}/${PLACES.length}か所が、あるはずの単元${wrong.map(([body, name, lat, lon]) => `\n  ${BODIES[body].name} ${name}: ${unitAt(body, lat, lon)?.code}`).join('')}`);

// ---- クレーター(イオはパテラ)の単元の真ん中と、地名の中心のずれ。小さすぎる物と、隣の同じ単元とつながっている物は除く
console.log('');
const HOLES = { moon: 'Cc Ec Ic Ic1 Ic2 Icf Isc It Nc pNc', mars: 'AHi', mercury: 'c1 c2 c3 c4 c5 cu', io: 'Pby Pbw Prb Pl PFd PFb PFu', europa: 'c', ganymede: 'c1 c2 c3 cu' };
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
for (const body of ROCKY) {
  const grid = grids[body];
  const radius = BODIES[body].mean;
  const cell = Math.PI * radius / TALL;
  const ids = new Set(HOLES[body].split(' ').map((code) => 1 + SHEETS[body].units.findIndex((unit) => unit.code === code)));
  const off = [];
  for (const [, lat, lon, size, type] of JSON.parse(readFileSync(`${root}public/planets/${body}-names.json`, 'utf8'))) {
    if (type !== (body === 'io' ? 'PE' : 'AA') || size < 8 * cell || size > 250 || Math.abs(lat) > 70) continue;
    const [x0, y0] = [(lon + 180) / 360 * WIDE, (90 - lat) / 180 * TALL].map(Math.floor);
    const here = grid[y0 * WIDE + x0];
    if (!ids.has(here)) continue;
    const reach = size * (body === 'mars' ? 2.5 : 1.05); // 火星のクレーターの単元には、形のふぞろいな、広い放出物が入っている
    const seen = new Set([y0 * WIDE + x0]);
    const list = [[x0, y0]];
    let [east, north, sum, free] = [0, 0, 0, true];
    while (list.length && free) {
      const [x, y] = list.pop();
      const a = (90 - (y + 0.5) / TALL * 180) * Math.PI / 180;
      const [dx, dy] = [((x + 0.5) / WIDE * 360 - 180 - lon) * Math.PI / 180 * Math.cos(a) * radius, (a - lat * Math.PI / 180) * radius];
      if (Math.hypot(dx, dy) > reach) free = false;
      const w = Math.cos(a);
      [east, north, sum] = [east + w * dx, north + w * dy, sum + w];
      for (const [i, j] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        const at = j * WIDE + (i + WIDE) % WIDE;
        if (grid[at] === here && !seen.has(at)) { seen.add(at); list.push([i, j]); }
      }
    }
    if (free) off.push([east / sum, north / sum]);
  }
  const [far, dx, dy] = [off.map(([a, b]) => Math.hypot(a, b)), off.map(([a]) => a), off.map(([, b]) => b)].map(middle);
  console.log(`${judge(far < (body === 'mars' ? 4 : 2) * cell && Math.hypot(dx, dy) < 1.05 * cell)} ${BODIES[body].name}の${off.length}個のくぼ地の真ん中と、地名の中心: ずれの中央値 ${far.toFixed(1)}km、全体のずれ 東へ${dx.toFixed(1)}km・北へ${dy.toFixed(1)}km(1升は${cell.toFixed(1)}km)`);
}

// ---- 時代・文・色
for (const body of ROCKY) {
  const sheet = SHEETS[body];
  const { eras, kin, models, units } = sheet;
  const firm = units.every(({ first, last, origin }) => (first === null) === (last === null) && (first === null || (first <= last && first >= 0 && last < eras.length)) && kin.some((one) => one.origin === origin));
  const used = kin.every(({ origin }) => units.some((unit) => unit.origin === origin));
  const falling = models.every((_, m) => eras.slice(1).every(({ from }, i) => from.length === models.length && (i === 0 || from[m] < eras[i].from[m]))) && !eras[0].from.length;
  const texts = units.map(({ what, name }) => [name.length, what.length]);
  const longest = [Math.max(...texts.map(([a]) => a)), Math.max(...texts.map(([, b]) => b))];
  const styled = units.every(({ what, name }) => /です。$|ます。$|せん。$|ました。$|かもしれません。$/.test(what) && !/です$|[A-Z]{3}/.test(name));
  const inks = new Set(units.map((unit) => colorOf(sheet, unit, 'rock')));
  console.log(`${judge(firm && used && falling && styled && longest[0] <= 15 && longest[1] <= 66 && inks.size === kin.length)} ${BODIES[body].name}: 時代${eras.length}、仲間${kin.length}、いちばん長い名前 ${longest[0]}字・説明 ${longest[1]}字`);
}
console.log('\n年代の文');
for (const [body, code] of [['moon', 'Im2'], ['moon', 'pNt'], ['moon', 'Cc'], ['moon', 'EIp'], ['mars', 'mNh'], ['mars', 'lNh'], ['mars', 'Nhu'], ['mars', 'HNt'], ['mars', 'AHv'], ['mars', 'Aa'], ['mars', 'ANa'], ['mars', 'lAv'], ['mercury', 'ps'], ['mercury', 'pi'], ['mercury', 'ptu'], ['io', 'Fd'], ['ganymede', 'l'], ['ganymede', 'p'], ['europa', 'c']]) {
  const sheet = SHEETS[body];
  const unit = sheet.units.find((one) => one.code === code);
  console.log(`  ${BODIES[body].name} ${code} ${unit.name}: ${eraText(sheet, unit)} / ${ageText(sheet, unit) ?? '─'} / 時代の色 ${colorOf(sheet, unit, 'era') ?? 'なし'}`);
}
for (const body of ROCKY) if (SHEETS[body].models.length) console.log(`  ${BODIES[body].name}の時代の始まり: ${SHEETS[body].eras.map(({ name }, i) => `${name} ${startText(SHEETS[body], i)}`).join('、')}`);

// ---- 凡例の広さ。仲間の和は、地質図のある範囲。時代の和は、時代の分けられている範囲
console.log('');
for (const body of ROCKY) {
  const sheet = SHEETS[body];
  const sum = (by) => keyedOf(sheet, by, null).items.reduce((total, { area: [only] }) => total + only, 0);
  const dated = sheet.units.filter(({ first }) => first !== null);
  const wide = areaOf(dated.filter(({ first, last }) => first !== last));
  const good = Math.abs(sum('rock') - coverOf(sheet)) < 0.001 && Math.abs(sum('era') + wide - areaOf(dated)) < 0.001;
  const picked = ['rock', 'era'].every((by) => keyedOf(sheet, by, null).items.every((_, i) => keyedOf(sheet, by, i).chosen === i && keyedOf(sheet, by, i).note.length > 3));
  console.log(`${judge(good && picked)} ${BODIES[body].name}の凡例: 仲間の和 ${sum('rock').toFixed(1)}%、1つの時代の土地 ${sum('era').toFixed(1)}%、時代をまたぐ土地 ${wide.toFixed(1)}%、時代が分けられていない土地 ${(coverOf(sheet) - areaOf(dated)).toFixed(1)}%`);
}
const starts = periods();
const ordered = starts.every(({ at, model, from }, i) => { const before = starts[i - 1]; return !before || before.at !== at || before.model !== model || before.from === null || from === null || from < before.from || (at === 'earth' && from === 0.5388); });
console.log(`${judge(ordered)} 時代の区切り: ${starts.length}件`);

// ---- 年齢の表と文
const order = AGES.every(({ old, young, best = young }) => old <= 4.567 && young >= 0 && old >= young && best <= old && best >= young);
console.log(`\n${judge(order)} 地面の年齢: ${AGES.length}件、${new Set(AGES.map(({ at }) => at)).size}天体`);
const stories = Object.keys(BODIES).map((kind) => [kind, storyOf(kind)]);
const sound = stories.every(([, { text, src }]) => text.length > 30 && /。$/.test(text) && src.length && src.every((key) => AGE_SOURCES[key]));
console.log(`${judge(sound)} 土地の歴史: ${stories.length}天体、いちばん長い文 ${Math.max(...stories.map(([, { text }]) => text.length))}字、使っていない出典: ${Object.keys(AGE_SOURCES).filter((key) => !stories.some(([, { src }]) => src.includes(key)) && !AGES.some(({ src }) => src === key)).join('、') || 'なし'}`);
console.log(`${judge(Object.keys(BODIES).filter((kind) => !ROCKY.includes(kind) && agesOf(kind).length).every((kind) => /。$/.test(lackOf(kind))))} 地質図を重ねていない理由`);
console.log(`  年齢のない天体: ${Object.keys(BODIES).filter((kind) => !agesOf(kind).length && !ROCKY.includes(kind)).map((kind) => BODIES[kind].name).join('、')}`);
for (const [name, text, lines] of [['単元', unitsCsv(ROCKY.map((body) => SHEETS[body])), 1 + ROCKY.reduce((total, body) => total + SHEETS[body].units.length, 0)], ['年齢', agesCsv(), 1 + AGES.length], ['時代', periodsCsv(), 1 + starts.length]]) {
  const rows = text.trim().split('\r\n');
  const wide = new Set(rows.map((row) => row.replace(/"(?:[^"]|"")*"/g, '').split(',').length));
  console.log(`${judge(wide.size === 1 && rows.length === lines)} ${name}のCSV: ${rows.length}行`);
}
console.log(bad ? `\n合わないもの: ${bad}` : '\nすべて合っている');
process.exitCode = bad ? 1 : 0;
