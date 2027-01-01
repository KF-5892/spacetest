import { Tracer, footsteps, mapOf, smooth } from '../sky/harmonics';
import type { Coefficients, FieldMap, Line, Shape } from '../sky/harmonics';

// 磁場の地図と磁力線(FR-80)を、画面の動きを止めないように、裏で計算する

export interface Order {
  id: number;
  key: string; // 天体と年代。同じものの地図は、計算し直さない
  model: Coefficients;
  shape: Shape; // 地図を作る面
  tall: number; // 地図の升目の、縦の数
  // 磁力線を出発させる面と、線を切る距離、線の数。both なら、磁力線が入る所からもたどって、遠くへ続く線だけを加える
  lines?: { model: Coefficients; shape: Shape; far: number; count: number; both: boolean };
}
export interface Answer {
  id: number;
  map?: FieldMap;
  lines?: Line[];
  done: boolean;
}

const KEPT = 4;    // 覚えておく地図の数
const PAUSE = 60;  // 線を、この時間(ミリ秒)ごとにまとめて渡す
const STRIDE = 37; // 出発点を、飛び飛びに選ぶ。描いている途中でも、全体の形が分かるように
const maps = new Map<string, FieldMap>();

onmessage = ({ data: { id, key, model, shape, tall, lines } }: MessageEvent<Order>) => {
  const reply = (answer: Omit<Answer, 'id'>) => postMessage({ id, ...answer } satisfies Answer);
  const map = maps.get(key) ?? mapOf(model, shape, tall);
  maps.delete(key);
  maps.set(key, map);
  if (maps.size > KEPT) maps.delete(maps.keys().next().value!);
  if (!lines) return reply({ map, done: true });

  const tracer = new Tracer(lines.model, lines.shape, lines.far);
  let made: Line[] = [];
  let since = performance.now();
  for (const sign of lines.both ? [1, -1] as const : [1] as const) {
    const feet = footsteps(map, lines.shape, lines.count, sign);
    for (let i = 0; i < feet.length; i++) {
      const { line, back } = tracer.trace(feet[(i * STRIDE) % feet.length], sign);
      if (sign > 0 || !back) made.push(smooth(line));
      if (performance.now() - since < PAUSE) continue;
      reply({ lines: made, done: false });
      [made, since] = [[], performance.now()];
    }
  }
  reply({ lines: made, done: true });
};
