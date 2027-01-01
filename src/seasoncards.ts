import type { Card } from './cards';
import { BODIES } from './sky/bodies';
import type { BodyKind } from './sky/bodies';
import { climeOf } from './sky/climes';
import { seasonTitle } from './sky/daylight';
import { SEASONS, slow, slowSun } from './sky/seasons';
import { summaryOf } from './sky/seasontables';
import { cycleText, lengthText, tiltText } from './ui/daywords';
import { number, three } from './ui/words';

// 季節の解説カード(FR-83)。位置と自転の軸の計算から、初めて開くときに作る

const made = new Map<string, Card | undefined>();
export function seasonCard(title: string): Card | undefined {
  if (!made.has(title)) {
    const kind = (Object.keys(BODIES) as BodyKind[]).find((one) => seasonTitle(one) === title);
    made.set(title, kind && write(kind));
  }
  return made.get(title);
}

function write(kind: BodyKind): Card {
  const { tilt, year, day, spans, most, least, middle, poles } = summaryOf(kind);
  const turns = (24 * year) / day;
  const figures: [string, string][] = [
    ['軸の傾き', tiltText(tilt)],
    ['1年', `${cycleText(year)}(昼と夜は${number(turns, turns < 1000 ? 1 : 0)}回)`],
    ['昼と夜の1回り', lengthText(day)],
  ];
  if (spans) {
    const long = spans[0] + spans[1] > 1800;
    figures.push([`${SEASONS.map(([name]) => name).join('・')}(北半球)`, `${spans.map((span) => (long ? number(span / 365.25, 1) : number(span))).join('・')}${long ? '年' : '日'}`]);
  }
  figures.push(
    ['太陽に近い/遠いときの光', `${three(most)}/${three(least)} W/m²`],
    ['1年の平均(赤道、極)', `${slow(kind) ? `経度で${[90, 0].map((lon) => three(slowSun().at(0, lon))).join('〜')}` : three(middle)}、${three(poles)} W/m²`],
  );
  const { text, sources } = climeOf(kind);
  return {
    season: kind, figures, text, sources,
    note: '値は、位置と自転の軸から計算したものです。光の強さは、大気の上での値で、「近い/遠いときの光」は太陽に向いた面が、「平均」は水平な地面が受ける分です。雲や塵で弱まる分と、山や輪の影は、入れていません。',
  };
}
