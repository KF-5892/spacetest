import type { Card } from './cards';
import { BODIES } from './sky/bodies';
import type { BodyKind } from './sky/bodies';
import { ROCKY, rocks } from './sky/rocks';
import type { Rocky } from './sky/rocks';
import type { Keyed } from './world/charted';

// 地質の解説カード(FR-82)。地質の表(sky/strata.ts)から、初めて開くときに作る。表を読み込むまでは、出さない

export const rockTitle = (kind: BodyKind, by: Keyed['by']): string => `${BODIES[kind].name}の${by === 'rock' ? '地質' : '地質年代'}`;

const made = new Map<string, Card | undefined>();
export function rockCard(title: string): Card | undefined {
  if (!rocks()) return undefined;
  if (!made.has(title)) {
    const about = (by: Keyed['by']) => ROCKY.find((kind) => rockTitle(kind, by) === title);
    const [rock, era] = [about('rock'), about('era')];
    made.set(title, rock ? write(rock, 'rock') : era && write(era, 'era'));
  }
  return made.get(title);
}

function write(kind: Rocky, by: Keyed['by']): Card {
  const { AGE_SOURCES, SHEETS, coverOf, keyedOf, shareText, startText, storyOf } = rocks()!;
  const sheet = SHEETS[kind];
  const { eras, models, scale, from, note, title } = sheet;
  const cover = coverOf(sheet);
  const { items } = keyedOf(sheet, by, null);
  const { text, src } = storyOf(kind);
  const figures: [string, string][] = by === 'rock'
    ? [...(cover < 97 ? [['図に載っている範囲', `全体の${shareText(cover)}`] as [string, string]] : []), ...[...items].sort((a, b) => b.area[0] - a.area[0]).map(({ name, area }): [string, string] => [name, `全体の${shareText(area[0])}`])]
    : eras.map((era, i) => [era.name, !models.length ? `全体の${shareText(items[i].area[0])}` : startText(sheet, i)]);
  // 時代の決め方。イオにはクレーターがない
  const how = `時代は、土地の重なり方で決めます。ほかの土地をおおったり、切ったりしている土地のほうが、新しい物です。${kind === 'io' ? '' : 'クレーターの多い土地ほど、古い物です。'}${models.length
    ? '何億年前かは、クレーターの数から見積もった値です。' : '何億年前からかは、決められていないので、順番だけを示しています。割合は、その時代だけにできた土地の広さです。'}`;
  return {
    rock: kind, figures,
    text: by === 'rock' ? text : how,
    note: by === 'rock' ? `${from}をもとにした、${scale}の図です。土地や時代の日本語の名前は、このアプリでの呼び方です。` : note,
    sources: [...new Map([[sheet.url, `${sheet.by}「${title}」`] as const, ...src.map((key) => [AGE_SOURCES[key][1], AGE_SOURCES[key][0]] as const)].reverse()).entries()].reverse().map(([url, name]) => [name, url]),
  };
}
