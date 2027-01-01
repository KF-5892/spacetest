import { BODIES } from '../sky/bodies';
import { figureOf } from '../sky/geodesy';
import type { FieldMap, Line, Shape } from '../sky/harmonics';
import { loadMagnet, magnetOf, magnetismOf, yearOf } from '../sky/magnetism';
import type { Magnetism, MagnetKind } from '../sky/magnetism';
import type { Answer, Order } from './magnetics.worker';

// 磁場の地図と磁力線(FR-80)を、裏で計算させる窓口。同じ地図は、宇宙の景色と太陽系の地図で使い回す

const FAR = 8; // 磁力線を切る、中心からの距離(半径)。磁気圏がこれより小さければ、その端まで
const CRUST = { far: 1.6, count: 260 }; // 岩に残った磁場では、低い輪がたくさんできる
const COUNT = 110; // 出る線と入る線の、それぞれの数。スマホでは半分
const waiting = new Map<number, (answer: Answer) => void>();
let worker: Worker | null = null;
let orders = 0;

function ask(order: Omit<Order, 'id'>, take: (answer: Answer) => void): void {
  if (!worker) {
    worker = new Worker(new URL('./magnetics.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      const give = waiting.get(data.id);
      if (data.done) waiting.delete(data.id);
      give?.(data);
    };
  }
  waiting.set(++orders, take);
  worker.postMessage({ ...order, id: orders } satisfies Order);
}

// どの地図を使うか。地球の磁場は少しずつ変わるので、半年ごとに作り直す
export const epochOf = (kind: MagnetKind, date: number): string => (kind === 'earth' ? `earth-${Math.round(2 * yearOf(date)) / 2}` : kind);

function orderOf(field: Magnetism, key: string): Omit<Order, 'id'> {
  const { flat, graphic } = figureOf(field.kind);
  return { key, model: field.model, shape: { flat, graphic }, tall: magnetOf(field.kind).top > 60 ? 360 : 180 };
}

export interface FieldChart {
  field: Magnetism; // 地図のもとになった磁場
  map: FieldMap;
}
const charts = new Map<string, Promise<FieldChart>>();

export function chartField(kind: MagnetKind, date: number): Promise<FieldChart> {
  const key = epochOf(kind, date);
  const made = charts.get(key);
  if (made) return made;
  for (const old of charts.keys()) if (kind === 'earth' && old.startsWith(kind)) charts.delete(old);
  const chart = loadMagnet(kind).then(() => new Promise<FieldChart>((resolve) => {
    const field = magnetismOf(kind, date)!;
    ask(orderOf(field, key), ({ map }) => resolve({ field, map: map! }));
  }));
  charts.set(key, chart);
  chart.catch(() => charts.delete(key));
  return chart;
}

// 磁力線を切る距離(赤道半径)
export function reachOf(kind: MagnetKind): number {
  const { crust, pause } = magnetOf(kind);
  return crust ? CRUST.far : Math.min(FAR, pause?.[0] ?? FAR);
}

// 磁力線を引く。できた分から take に渡す。shape は、景色に描いた天体の形
export async function traceField(kind: MagnetKind, date: number, shape: Shape, small: boolean, take: (lines: Line[], done: boolean) => void): Promise<void> {
  await loadMagnet(kind);
  const field = magnetismOf(kind, date)!;
  const order = orderOf(field, epochOf(kind, date));
  const { base, crust } = magnetOf(kind);
  const radius = base / (kind === 'earth' ? BODIES.earth.mean : BODIES[kind].equator); // 地球だけは、平均の半径の球として描いてある
  const count = (crust ? CRUST.count : COUNT) / (small ? 2 : 1);
  ask({ ...order, lines: { model: { ...field.model, radius }, shape: { flat: shape.flat, graphic: shape.graphic }, far: reachOf(kind), count, both: !crust } }, ({ lines, done }) => take(lines!, done));
}
