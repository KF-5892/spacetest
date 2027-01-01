import type { Card } from './cards';
import { BODIES } from './sky/bodies';
import type { BodyKind } from './sky/bodies';
import { BASES, INSIDES, WITHIN, interiorOf } from './sky/interiors';
import { atmospheres, pressure, three } from './ui/words';

// 内部のつくりの解説カード(FR-79)。層の模型から書く。初めて開くときに作る

export const insideTitle = (kind: BodyKind): string => `${BODIES[kind].name}の内部`;

const made = new Map<string, Card | undefined>();
export function insideCard(title: string): Card | undefined {
  if (!made.has(title)) {
    const kind = WITHIN.find((one) => insideTitle(one) === title);
    made.set(title, kind && write(kind));
  }
  return made.get(title);
}

function write(kind: BodyKind): Card {
  const inside = interiorOf(kind);
  const { basis, inertia, text, sources } = INSIDES[kind];
  const core = inside.look(0);
  const measured = inertia ? `測定 ${inertia[0].toFixed(3)}${(inertia[1] ?? 0) >= 0.001 ? `±${inertia[1]!.toFixed(3)}` : ''}` : '測定なし';
  return {
    layers: kind,
    figures: [
      ['根拠', BASES[basis]],
      ['中心の圧力', `${pressure(core.pressure)}(${atmospheres(core.pressure)})`],
      ['中心の密度', `${three(core.density)} g/cm³`],
      ['慣性モーメント係数', `${inside.inertia.toFixed(3)}(${measured})`],
    ],
    text,
    note: '色は物の種類を表す印で、実際の色ではありません。圧力は、密度から計算した値です。慣性モーメント係数は、重い物が中心に集まっているほど小さくなります(中身が一様な球なら0.4)。',
    sources,
  };
}
