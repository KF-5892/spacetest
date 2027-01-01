import type { BodyKind, PlanetKind } from './bodies';

// 探査機の記録(missions.ts)は大きいので、使うときに読み込む。読み込む前から要る値だけを、ここに置く(tools/planets/check_missions.mjs が、記録と合うかを確かめる)

type Records = typeof import('./missions');
let records: Records | null = null;
let loading: Promise<Records> | null = null;

// まだ読み込んでいなければ null
export const crafts = (): Records | null => records;

export function loadCrafts(): Promise<Records> {
  if (!loading) {
    loading = import('./missions').then((module) => (records = module));
    loading.catch(() => { loading = null; }); // 次に必要になったときに、取り直す
  }
  return loading;
}

export const RECORDED = Date.UTC(2027, 0, 1); // この日までの記録
// 探査機が降りた所や、落ちた所のある天体
export const SITED: readonly BodyKind[] = ['mercury', 'venus', 'moon', 'mars', 'jupiter', 'saturn', 'titan'];
// 天体ごとの、初めて探査機が訪れた年・訪れた探査機の数・いま調べている数
export const VISITS: Record<Exclude<PlanetKind, 'earth'> | 'moon', readonly [first: number, craft: number, active: number]> = {
  mercury: [1974, 3, 1], venus: [1962, 32, 0], moon: [1959, 90, 4], mars: [1965, 38, 7], jupiter: [1973, 9, 1], saturn: [1979, 4, 0], uranus: [1986, 1, 0], neptune: [1989, 1, 0],
};
