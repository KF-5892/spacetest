import type { Card } from './cards';
import { BODIES } from './sky/bodies';
import type { BodyKind } from './sky/bodies';
import { FIELDED, SUMS, aboutField, isMagnet, levelOf, magnetOf, originOf, pauseOf, unitOf } from './sky/magnetism';
import type { FieldKind, MagnetKind } from './sky/magnetism';
import { number, strength, three } from './ui/words';

// 磁場の解説カード(FR-80)と、磁場の値の書き方。カードは、初めて開くときに作る

export const fieldTitle = (kind: BodyKind): string => `${BODIES[kind].name}の磁場`;

// 磁石としての大きさを、地球と比べる
export function timesEarth(moment: number): string {
  const times = moment / SUMS.earth.moment!;
  return `地球の${times < 1 ? `${three(1 / times)}分の1` : `${three(times)}倍`}`;
}
export const tiltText = (kind: MagnetKind, tilt: number): string => (SUMS[kind].bound ? `${SUMS[kind].bound}°より小さい` : `${number(tilt, 1)}°`);
export const pauseText = (kind: MagnetKind): string => `半径の${pauseOf(kind, '倍か')}倍`;

const made = new Map<string, Card | undefined>();
export function fieldCard(title: string): Card | undefined {
  if (!made.has(title)) {
    const kind = FIELDED.find((one) => fieldTitle(one) === title);
    made.set(title, kind && write(kind));
  }
  return made.get(title);
}

function write(kind: FieldKind): Card {
  const figures: [string, string][] = [['成り立ち', originOf(kind)]];
  if (isMagnet(kind)) {
    const { mean, most, moment, tilt } = SUMS[kind];
    const unit = unitOf(kind);
    figures.push([`強さ(${levelOf(kind)}の平均)`, strength(mean, unit)]);
    if (moment === null) figures.push(['いちばん強い所', strength(most, unit)]);
    else figures.push(['磁石としての大きさ', timesEarth(moment)], ['自転の軸との傾き', tiltText(kind, tilt!)], ['磁気圏の端(中心から)', pauseText(kind)]);
  } else figures.push(kind === 'moon' ? ['アポロの着陸地点での強さ', '3〜327 nT'] : ['あるとしても', '地球の10万分の1より弱い']);
  const { text, sources } = aboutField(kind);
  return { field: kind, figures, text, note: isMagnet(kind) ? `値は、天体の磁場だけのものです。太陽風や、まわりを流れる電流が作る磁場は、含みません。${magnetOf(kind).pause ? '磁気圏の端は、太陽の側の位置です。' : ''}` : undefined, sources };
}
