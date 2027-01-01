import type { BodyKind } from './bodies';

// 地質図(FR-82)。単元の表(strata.ts)は大きいので、使うときに読み込む。読み込む前から要る値だけを、ここに置く

type Strata = typeof import('./strata');
let strata: Strata | null = null;
let loading: Promise<Strata> | null = null;

// まだ読み込んでいなければ null
export const rocks = (): Strata | null => strata;

export function loadRocks(): Promise<Strata> {
  if (!loading) {
    loading = import('./strata').then((module) => (strata = module));
    loading.catch(() => { loading = null; }); // 次に必要になったときに、取り直す
  }
  return loading;
}

// 全体の地質図が公開されていて、重ねられる天体
export const ROCKY = ['mercury', 'moon', 'mars', 'io', 'europa', 'ganymede'] as const;
export type Rocky = (typeof ROCKY)[number];
export const isRocky = (kind: BodyKind): kind is Rocky => (ROCKY as readonly BodyKind[]).includes(kind);

// 地質図の升目(public/planets/*-geology.bin)の数。1行目が北、左の端が東経−180度
export const WIDE = 4096;
export const TALL = 2048;

export interface Ids {
  ids: Uint8Array<ArrayBuffer>;
  wide: number;
  tall: number;
}
// 番号の升目を取り寄せる。狭い画面や、平らな地図では、1つおきに読んで軽くする
export async function fetchIds(kind: Rocky, small: boolean): Promise<Ids> {
  const reply = await fetch(`${import.meta.env.BASE_URL}planets/${kind}-geology.bin`);
  if (!reply.ok || !reply.body) throw new Error(`${kind}-geology: ${reply.status}`);
  const all = new Uint8Array(await new Response(reply.body.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  if (all.length !== WIDE * TALL) throw new Error(`${kind}-geology: 大きさが違う`);
  if (!small) return { ids: all, wide: WIDE, tall: TALL };
  const [wide, tall] = [WIDE / 2, TALL / 2];
  const ids = new Uint8Array(wide * tall);
  for (let y = 0, at = 0; y < tall; y++) for (let x = 0; x < wide; x++) ids[at++] = all[(2 * y + 1) * WIDE + 2 * x + 1];
  return { ids, wide, tall };
}
