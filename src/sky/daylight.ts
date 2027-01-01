import type { Card } from '../cards';
import { BODIES } from './bodies';
import type { BodyKind } from './bodies';

// 季節と、日の当たり方(FR-83)。計算(seasons.ts)・地図(world/sunmap.ts)・解説(seasoncards.ts)は、使うときに読み込む

type Daylight = typeof import('../world/sunmap');
let parts: Daylight | null = null;
let loading: Promise<Daylight> | null = null;

// まだ読み込んでいなければ null
export const daylight = (): Daylight | null => parts;

export function loadDaylight(): Promise<Daylight> {
  if (!loading) {
    loading = import('../world/sunmap').then((module) => (parts = module));
    loading.catch(() => { loading = null; }); // 次に必要になったときに、取り直す
  }
  return loading;
}

export const seasonTitle = (kind: BodyKind): string => `${BODIES[kind].name}の季節`;
export const seasonCard = (title: string): Card | undefined => parts?.seasonCard(title);
