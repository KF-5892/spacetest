// src/sky/missions.ts の、探査機の記録を確かめる
//   node check_missions.mjs
//  - 日付・位置・名前・出典の書き方に、誤りや抜けがないか
//  - 着陸地点の、発表されている標高が、このアプリの地図の標高と合うか
//  - 着陸地点が、国際天文学連合(IAU)の地名の位置と合うか
//  - 説明の文にある数や「いちばん」が、記録から計算した値と合うか
//  - 記録を読み込む前から使う値(src/sky/crafts.ts)と、解説カードの名前(src/craftcards.ts)が、記録と合うか
import { build } from 'vite';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url).pathname;
const entry = join(mkdtempSync(join(tmpdir(), 'missions-')), 'entry.ts');
writeFileSync(entry, `export * from '${root}src/sky/missions.ts'; export { RECORDED, SITED, VISITS, loadCrafts } from '${root}src/sky/crafts.ts'; export { craftCard, craftTitle } from '${root}src/craftcards.ts'; export { CARDS } from '${root}src/cards.ts';
export { SITE_PLACES } from '${root}src/world/site/places.ts'; export { GIANT_PLACES } from '${root}src/world/giant/places.ts'; export { BODIES } from '${root}src/sky/bodies.ts'; export { apart, placesOf } from '${root}src/sky/names.ts'; export { HIGH, fetchHeights } from '${root}src/world/mapped.ts';`);
const out = await build({ root, configFile: false, logLevel: 'silent', build: { write: false, minify: false, lib: { entry, formats: ['es'] }, rollupOptions: { output: { codeSplitting: false } } } });
const file = entry.replace('.ts', '.mjs');
writeFileSync(file, out[0].output[0].code);
globalThis.fetch = async (url) => new Response(readFileSync(join(root, 'public', String(url).replace(/^\.?\//, ''))));
const { ASTRAY, BODIES, CARDS, COMING, GIANT_PLACES, HIGH, MISSIONS, RECORDED: NOW, SITED, SITE_PLACES, TARGETS, VISITS, apart, craftCard, craftTitle, endOf, fetchHeights, historyOf, loadCrafts, missionsCsv, missionsOf, placesOf, sourceOf, spotOf, startOf, sumOf } = await import(pathToFileURL(file));

const DAY = 86400e3;
const YEAR = 365.25 * DAY;
let bad = 0;
const judge = (ok) => { if (!ok) bad++; return ok ? '○' : '×'; };
const near = (value, target, allowed) => Math.abs(value - target) <= allowed;
const of = (id, at) => MISSIONS.find((one) => one.id === id && (!at || one.at === at));
const last = (one) => (one.to === 'now' ? NOW : one.to ? endOf(one.to) : startOf(one.from));
const life = (one) => last(one) - startOf(one.from);
const km = (a, b) => (apart(spotOf(a), spotOf(b)) * Math.PI * BODIES[a.at].mean) / 180;
const list = (title, wrong) => console.log(`${judge(!wrong.length)} ${title}${wrong.length ? `: ${wrong.join('、')}` : ''}`);
const named = (one) => `${one.at}/${one.id}`;

console.log(`記録 ${MISSIONS.length}件、いま向かっている物 ${COMING.length}件`);
const keys = MISSIONS.map(named);
list('同じ記録が2つない', keys.filter((key, i) => keys.indexOf(key) !== i));
const sites = MISSIONS.filter((one) => one.spot).map((one) => one.name);
list('地図に出る名前が重ならない', sites.filter((name, i) => sites.indexOf(name) !== i));
const DATE = /^\d{4}(-\d\d(-\d\d(T\d\d:\d\d)?)?)?$/;
const real = (text) => DATE.test(text) && !Number.isNaN(startOf(text)) && (text.length < 10 || new Date(startOf(text)).toISOString().startsWith(text));
list('日付が正しい', MISSIONS.filter((one) => ![one.from, ...(one.to && one.to !== 'now' ? [one.to] : []), ...(one.also ?? [])].every(real)).map(named));
list('日付の順が正しく、先の日付がない', MISSIONS.filter((one) => life(one) < 0 || last(one) > NOW || startOf(one.from) > NOW).map(named));
list('天体ごとに、着いた順に並んでいる(同じ探査機の着陸機などを除く)', TARGETS.flatMap((at) => missionsOf(at).filter((one, i, all) => i && one.id.split('/')[0] !== all[i - 1].id.split('/')[0] && startOf(one.from.slice(0, 10)) < startOf(all[i - 1].from.slice(0, 10)) - 200 * DAY).map(named)));
list('位置が範囲の中にある', MISSIONS.filter(({ spot }) => spot && !(Math.abs(spot[0]) <= 90 && Math.abs(spot[1]) <= 180)).map(named));
list('降りた物とぶつかった物に、位置がある(位置が分かっていないベネラ3号を除く)', MISSIONS.filter((one) => (one.deed === 'land' || one.deed === 'hit') && !one.spot && one.id !== 'venera-3').map(named));
list('位置の確かさと、ずれの見込みが、位置のある物だけに付いている', MISSIONS.filter((one) => (one.known || one.off) && !one.spot).map(named));
const used = [...MISSIONS, ...COMING].flatMap((one) => one.src.map((key) => [one.name, key]));
list(`出典がそろっている(${new Set(used.map(([, key]) => key)).size}種類)`, [...MISSIONS, ...COMING].filter((one) => !one.src.length || one.src.some((key) => !/^https:\/\/[^ ]+$/.test(sourceOf(key)?.[1] ?? ''))).map((one) => one.name));
list('文が「。」で終わり、半角の記号がまじらない', [...MISSIONS.map((one) => one.note), ...COMING.map((one) => one.note), ...TARGETS.map(historyOf), ...Object.values(ASTRAY)].filter((text) => !text.endsWith('。') || /[!?;:~]|。。|、、|\d-\d|undefined|NaN/.test(text)).map((text) => text.slice(0, 20)));

// ------------------------------------------------------------
console.log('\n着陸地点の、発表されている標高(m)と、このアプリの地図の標高');
// 月は LROC の座標の表と、写真の説明。火星は論文。金星はベネラの位置での標高(論文)。このアプリの値は、約1/3度ごとの平均
const HIGHS = {
  moon: {
    'ranger-6': -1996, 'ranger-7': -1791, 'ranger-8': -2165, 'ranger-9': -1531, 'surveyor-1': -1889, 'surveyor-3': -1433, 'surveyor-5': -2052, 'surveyor-6': -757, 'surveyor-7': 81, 'apollo-11': -1926, 'apollo-12': -1422,
    'luna-16': -2452, 'luna-17': -2471, 'apollo-14': -1062, 'apollo-15': -1931, 'luna-20': -1780, 'apollo-16': 8, 'apollo-17': -2626, 'luna-21': -2680, 'luna-23': -3668, 'luna-24': -3670, grail: 750, ladee: 2803,
    'change-3': -2630, beresheet: -2613, 'chandrayaan-2/vikram': 834, 'change-5': -2570, 'luna-25': -360, 'chandrayaan-3': 532, slim: -912, 'im-1': 2579, 'change-6': -5256, 'blue-ghost': -3650, resilience: -2431.6,
  },
  venus: { 'venera-8': 193.8, 'venera-9/lander': 1110, 'venera-10/lander': -87.1, 'venera-11': 234.1, 'venera-12': 594.5, 'venera-13': 429.6, 'venera-14': 485.4 },
  mars: { insight: -2613.4 },
};
const STEP = { mars: 20 };
for (const [at, table] of Object.entries(HIGHS)) {
  const metres = await fetchHeights(at, STEP[at] ?? (await stepOf(at)));
  const { wide, tall } = HIGH;
  const gaps = [];
  const wrong = [];
  for (const [id, height] of Object.entries(table)) {
    const [lat, lon] = of(id, at).spot;
    const [col, row] = [Math.floor(((lon + 180) / 360) * wide), Math.floor(((90 - lat) / 180) * tall)];
    // まわりの升目(約1度の広さ)の高低の間に入るか。平均の値なので、起伏の4分の1と100 mの余裕を見る
    const around = [-1, 0, 1].flatMap((j) => [-1, 0, 1].map((i) => metres[Math.min(tall - 1, Math.max(0, row + j)) * wide + ((col + i + wide) % wide)]));
    const [low, high] = [Math.min(...around), Math.max(...around)];
    const slack = (high - low) / 4 + 100;
    gaps.push(Math.abs(around[4] - height));
    if (height < low - slack || height > high + slack) wrong.push(`${id} ${height}、地図 ${low}〜${high}`);
  }
  gaps.sort((a, b) => a - b);
  list(`${BODIES[at].name} ${gaps.length}か所。差の中央値 ${gaps[gaps.length >> 1].toFixed(0)} m`, wrong);
}
async function stepOf(at) {
  const text = readFileSync(join(root, 'src/world/mapped.ts'), 'utf8');
  return Number(text.match(new RegExp(`^  ${at}: \\{[\\s\\S]*?\\n(?=  \\w+: \\{|\\};)`, 'm'))?.[0].match(/step: (\d+)/)?.[1] ?? 20);
}

// ------------------------------------------------------------
console.log('\n国際天文学連合の、着陸地点の地名');
const STATIO = { 'Statio Tranquillitatis': 'apollo-11', 'Guang Han Gong': 'change-3', 'Statio Tianhe': 'change-4', 'Statio Tianchuan': 'change-5', 'Statio Shiv Shakti': 'chandrayaan-3', 'Statio Tianjiang': 'change-6' };
const places = await placesOf('moon');
for (const [name, id] of Object.entries(STATIO)) {
  const place = places.find((one) => one.name === name);
  const gap = place && (apart(place, spotOf(of(id, 'moon'))) * Math.PI * BODIES.moon.mean) / 180;
  console.log(`${judge(place && gap < 1)} ${name}: ${of(id, 'moon').name}の位置との差 ${gap?.toFixed(2)} km`);
}

// ------------------------------------------------------------
console.log('\n説明の文の中の数(記録から計算した値)');
const [v9, v10, v13, v14] = ['venera-9/lander', 'venera-10/lander', 'venera-13', 'venera-14'].map((id) => of(id, 'venus'));
const moon = (id) => of(id, 'moon');
const mars = (id) => of(id, 'mars');
const years = (a, b) => (startOf(b.from) - startOf(a.from)) / YEAR;
const days = (a, b) => (startOf(b.from) - startOf(a.from)) / DAY;
const calendar = (a, b) => Number(b.from.slice(0, 4)) - Number(a.from.slice(0, 4));
const pole = (one) => ((90 - Math.abs(one.spot[0])) * Math.PI * BODIES[one.at].mean) / 180;
const SAID = [
  ['ベネラ10号の着陸機', /約1,600 km南/, km(v9, v10), 1550, 1700],
  ['ベネラ14号', /約1,000 km離れた/, km(v13, v14), 850, 1100],
  ['ベネラ14号', /ベネラ13号の4日後/, days(v13, v14), 3.5, 4.6],
  ['ベネラ12号', /4日早く/, days(of('venera-12', 'venus'), of('venera-11', 'venus')), 3.5, 4.5],
  ['マリナー5号', /ベネラ4号の翌日/, days(of('venera-4', 'venus'), of('mariner-5', 'venus')), 0.5, 1.7],
  ['ベネラ6号', /翌日/, days(of('venera-5', 'venus'), of('venera-6', 'venus')), 0.5, 1.5],
  ['パイオニア・ビーナス1号', /14年近く/, life(of('pioneer-venus-1', 'venus')) / YEAR, 13.5, 14],
  ['ビーナス・エクスプレス', /8年あまり/, life(of('venus-express', 'venus')) / YEAR, 8, 9],
  ['あかつき', /2010年に一度失敗し、5年後/, 2015 - 2010, 5, 5],
  ['アポロ12号', /約160 m/, 1000 * km(moon('surveyor-3'), moon('apollo-12')), 150, 170],
  ['アポロ12号', /2年半前/, years(moon('surveyor-3'), moon('apollo-12')), 2.4, 2.7],
  ['サーベイヤー3号', /2年半後/, years(moon('surveyor-3'), moon('apollo-12')), 2.4, 2.7],
  ['アポロ16号の小さな衛星', /34日/, (startOf('1972-05-29') - startOf('1972-04-24')) / DAY, 33, 36],
  ['嫦娥3号と玉兎号', /37年ぶり/, calendar(moon('luna-24'), moon('change-3')), 37, 37],
  ['嫦娥5号', /44年ぶり/, calendar(moon('luna-24'), moon('change-5')), 44, 44],
  ['ルナ25号', /47年前/, calendar(moon('luna-24'), moon('luna-25')), 47, 47],
  ['ハクトR', /1か月あまり/, (startOf('2023-04-25') - startOf('2023-03-21')) / DAY, 31, 45],
  ['クレメンタイン', /2か月あまり/, life(moon('clementine')) / DAY, 61, 80],
  ['ルナ22号', /1年あまり/, life(moon('luna-22')) / YEAR, 1, 1.5],
  ['ブルーゴースト', /2週間/, life(moon('blue-ghost')) / DAY, 13, 15],
  ['チャンドラヤーン3号', /南極から約600 km/, pole(moon('chandrayaan-3')), 570, 640],
  ['ビクラム(チャンドラヤーン2号)', /南極から約600 km/, pole(moon('chandrayaan-2/vikram')), 560, 640],
  ['バイキング1号の着陸機', /6年あまり/, life(mars('viking-1/lander')) / YEAR, 6, 7],
  ['バイキング2号の着陸機', /3年半/, life(mars('viking-2/lander')) / YEAR, 3.4, 3.7],
  ['マーズ・オデッセイ', /25年あまり/, life(mars('odyssey')) / YEAR, 25, 26],
  ['オポチュニティ', /14年あまり/, life(mars('opportunity')) / YEAR, 14, 15],
  ['メイブン', /11年あまり/, life(mars('maven')) / YEAR, 11, 12],
  ['メッセンジャー', /4年かけて/, life(of('messenger', 'mercury')) / YEAR, 4, 4.5],
  ['カッシーニ', /13年かけて/, life(of('cassini', 'saturn')) / YEAR, 12.9, 13.5],
  ['パイオニア11号', /3分の1の高さ/, of('pioneer-10', 'jupiter').near / of('pioneer-11', 'jupiter').near, 2.8, 3.3],
];
for (const [name, text, value, low, high] of SAID) console.log(`${judge(MISSIONS.some((one) => one.name === name && text.test(one.note)) && value >= low && value <= high)} ${name}「${text.source}」: ${Number(value.toPrecision(4))}`);

console.log('\n「いちばん」と「初めて」');
const before = (one, test) => missionsOf(one.at).filter((other) => other !== one && test(other) && startOf(other.from) < startOf(one.from));
const landed = (one) => one.deed === 'land' && one.luck !== 'lost';
const top = (one, rivals, size) => rivals.every((other) => size(other) < size(one));
const minutes = (one) => Number(one.sent?.match(/地面から([\d.]+)分/)?.[1] ?? 0);
const MOST = [
  ['ベネラ13号は、金星の地面でいちばん長く働いた', top(v13, missionsOf('venus').filter((one) => one !== v13), minutes)],
  ['ベガ2号のあと、金星の地面に降りた物はない', missionsOf('venus').filter((one) => one.deed === 'land').every((one) => startOf(one.from) <= startOf(of('vega-2', 'venus').from))],
  ['LROは、月のまわりをいちばん長く回っている', top(moon('lro'), missionsOf('moon').filter((one) => one.deed === 'orbit' && one !== moon('lro')), life)],
  ['チャンドラヤーン3号は、それまでの着陸でいちばん南', before(moon('chandrayaan-3'), landed).every((one) => one.spot[0] > moon('chandrayaan-3').spot[0])],
  ['ルナ24号のあと2013年まで、月に静かに降りた物はない', missionsOf('moon').filter(landed).every((one) => startOf(one.from) <= startOf(moon('luna-24').from) || startOf(one.from) >= Date.UTC(2013, 0, 1))],
  ['嫦娥4号は、月の裏側に初めて降りた', Math.abs(moon('change-4').spot[1]) > 90 && before(moon('change-4'), landed).every((one) => Math.abs(one.spot[1]) < 90)],
  ['フェニックスは、それまででいちばん北に降りた', before(mars('phoenix'), landed).every((one) => one.spot[0] < mars('phoenix').spot[0])],
  ['オデッセイは、地球のほかの惑星をいちばん長く回った', top(mars('odyssey'), MISSIONS.filter((one) => one.deed === 'orbit' && one.at !== 'moon' && one !== mars('odyssey')), life)],
  ['キュリオシティは、火星の地面でいちばん長く働いている', top(mars('curiosity'), missionsOf('mars').filter((one) => one.deed === 'land' && one !== mars('curiosity')), life)],
  ['オポチュニティは、スピリットの裏側', near(Math.abs(mars('opportunity').spot[1] - mars('spirit').spot[1]), 180, 5)],
  ['最初の記録と、初めてと書いた記録が合う', [['mercury', 'mariner-10'], ['venus', 'mariner-2'], ['mars', 'mariner-4'], ['jupiter', 'pioneer-10'], ['saturn', 'pioneer-11']].every(([at, id]) => missionsOf(at).every((one) => startOf(one.from) >= startOf(of(id, at).from)))],
  ['国ごとの「初めて」が合う(ルナ・プロスペクターより後)', [['moon', 'smart-1', 'ヨーロッパ'], ['moon', 'hiten', '日本'], ['moon', 'change-1', '中国'], ['moon', 'chandrayaan-1', 'インド'], ['moon', 'danuri', '韓国'], ['mars', 'nozomi', '日本'], ['mars', 'mars-express', 'ヨーロッパ'], ['mars', 'mom', 'インド'], ['mars', 'hope', 'アラブ首長国連邦'], ['mars', 'tianwen-1', '中国'], ['venus', 'venus-express', 'ヨーロッパ']]
    .every(([at, id, by]) => missionsOf(at).filter((one) => one.by === by).every((one) => startOf(one.from) >= startOf(of(id, at).from)))],
];
for (const [title, ok] of MOST) console.log(`${judge(ok)} ${title}`);

// ------------------------------------------------------------
console.log('\n天体ごとの数と、探査の歩みの文');
for (const at of TARGETS) {
  const { craft, first, tried, landed: done, active } = sumOf(at);
  console.log(`  ${BODIES[at].name}: 訪れた探査機 ${craft}、初めては ${first}年、着陸 ${done}/${tried}、いま調べている ${active}`);
}
const apollo = missionsOf('moon').filter((one) => /^apollo-\d+$/.test(one.id) && one.deed === 'land');
const kilos = apollo.reduce((sum, { note }) => sum + Number(note.match(/([\d.]+) kgの岩と土/)[1]), 0);
const running = missionsOf('mars').filter((one) => one.to === 'now');
const TOLD = [
  ['moon', /アポロの(\d+)回の着陸/, apollo.length], ['moon', /着陸で、(\d+)人/, apollo.length * 2], ['moon', /(\d+) kgの岩と土/, Math.round(kilos)],
  ['moon', /(\d+)年のあいだ着陸はありません/, calendar(moon('luna-24'), moon('change-3'))],
  ['mars', /(\d+)台の探査車/, running.filter((one) => one.deed === 'land').length], ['mars', /(\d+)機の周回機/, running.filter((one) => one.deed === 'orbit').length],
  ['venus', /でも、(\d+)分でした/, minutes(v13)], ['saturn', /カッシーニが(\d+)年かけて/, Math.round(life(of('cassini', 'saturn')) / YEAR)],
  ['mercury', /(\d{4})年にマリナー10号/, 1974], ['mars', /(\d{4})年にマリナー4号/, sumOf('mars').first], ['jupiter', /(\d{4})年に、パイオニア10号/, sumOf('jupiter').first], ['saturn', /(\d{4})年にパイオニア11号/, sumOf('saturn').first],
  ['uranus', /(\d{4})年に通りすぎた/, sumOf('uranus').first], ['neptune', /(\d{4})年に通りすぎた/, sumOf('neptune').first],
];
for (const [at, text, value] of TOLD) {
  const said = Number(historyOf(at).match(text)?.[1]);
  console.log(`${judge(said === value)} ${BODIES[at].name}「${text.source}」: 文 ${said}、計算 ${value}`);
}

// ------------------------------------------------------------
console.log('\n画面が使う値と、解説カード');
await loadCrafts();
list('訪れた年と機数が、記録と合う', Object.entries(VISITS).filter(([at, [first, craft, active]]) => { const sum = sumOf(at); return sum.first !== first || sum.craft !== craft || sum.active !== active; }).map(([at]) => at));
list('印のある天体が、記録と合う', TARGETS.filter((at) => SITED.includes(at) !== missionsOf(at).some((one) => one.spot)));
const titles = [...SITED.map(craftTitle), ...sites];
list(`印の解説カード${titles.length}枚が、どれも開き、ほかのカードと名前が重ならない`, titles.filter((title) => CARDS[title] || !craftCard(title)?.text || !craftCard(title).sources.length));
const grounds = [...SITE_PLACES, ...GIANT_PLACES];
const landings = MISSIONS.filter((one) => one.spot && craftCard(one.name).ground);
for (const one of landings) {
  const ground = grounds.find(({ id }) => id === craftCard(one.name).ground);
  const spots = ground?.sights ? ground.sights.map(({ name, at: [lat, lon] }) => [name, { lat, lon }]) : [[ground?.label, ground?.centre]];
  const [gap, name] = spots.map(([name, spot]) => [(apart(spot, spotOf(one)) * Math.PI * BODIES[one.at].mean) / 180, name]).sort((a, b) => a[0] - b[0])[0];
  console.log(`${judge(ground?.body === one.at && gap < 1)} ${one.name}の降りた所は、${ground?.label}で見られる「${name}」から ${gap.toFixed(2)} km`);
}

const csv = missionsCsv(null).trim().split('\r\n');
const wide = new Set(csv.map((row) => row.replace(/"(?:[^"]|"")*"/g, '').split(',').length));
console.log(`\n${judge(wide.size === 1 && csv.length === 1 + MISSIONS.length && !/NaN|undefined|null/.test(csv.join()))} CSV: ${csv.length}行、${[...wide]}列`);
console.log(bad ? `\n合わないもの: ${bad}` : '\nすべて合っている');
process.exitCode = bad ? 1 : 0;
