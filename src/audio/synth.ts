import { seededRandom } from '../world/heightfield';

// ============================================================
// 音を組み立てる部品。音源ファイルは使わず、すべてその場で合成する
// ============================================================

// 音の行き先。dry はそのまま、wet は残響を付けて鳴らす
export interface Bus {
  dry: GainNode;
  wet: GainNode;
}

export interface Kit {
  ctx: BaseAudioContext;
  rand: () => number;  // Math.random を使うと、星の並びが変わってしまう
  noise: AudioBuffer;  // 左右で別々の、ざあっという雑音
  drift: AudioBuffer;  // ゆっくり揺れる値(-1..1)。風の強弱などに使う
}

const REVERB = 2.2; // 残響の長さ(秒)

// 計算で作る、音の素材。fill は、左右それぞれの波形を埋める
export function render(ctx: BaseAudioContext, seconds: number, rate: number, fill: (wave: Float32Array, side: number) => void): AudioBuffer {
  const buffer = ctx.createBuffer(2, Math.round(seconds * rate), rate);
  for (let side = 0; side < 2; side++) fill(buffer.getChannelData(side), side);
  return buffer;
}

export function createKit(ctx: BaseAudioContext): Kit {
  const rand = seededRandom(Date.now());
  const noise = render(ctx, 5, ctx.sampleRate, (wave) => {
    for (let i = 0; i < wave.length; i++) wave[i] = rand() * 2 - 1;
  });
  // 乱数を、なめらかにつなぐ。端と端もつながる
  const drift = render(ctx, 2.4, 8000, (wave) => {
    const knots = Array.from({ length: 40 }, () => rand() * 2 - 1);
    for (let i = 0; i < wave.length; i++) {
      const u = (i / wave.length) * knots.length;
      const k = Math.floor(u);
      const f = u - k;
      wave[i] = knots[k] + (knots[(k + 1) % knots.length] - knots[k]) * f * f * (3 - 2 * f);
    }
  });
  return { ctx, rand, noise, drift };
}

// 広い所で鳴ったような残響。後になるほど小さく、こもった音にする
export function createReverb({ ctx, rand }: Kit): ConvolverNode {
  const reverb = ctx.createConvolver();
  reverb.buffer = render(ctx, REVERB, ctx.sampleRate, (wave) => {
    let low = 0;
    for (let i = 0; i < wave.length; i++) {
      const u = i / wave.length;
      low += (rand() * 2 - 1 - low) * (0.75 * (1 - u) ** 2 + 0.06);
      wave[i] = low * Math.min(1, i / (0.012 * ctx.sampleRate)) * 10 ** (-3 * u);
    }
  });
  return reverb;
}

export function gain(ctx: BaseAudioContext, value: number, ...outs: (AudioNode | AudioParam)[]): GainNode {
  const node = ctx.createGain();
  node.gain.value = value;
  for (const out of outs) node.connect(out as AudioNode);
  return node;
}

// 高さの変化を、1標本ごとではなく、128標本(約3ミリ秒)ごとに計算させる。聞こえ方は変わらず、数分の1の計算で済む
function coarse({ frequency, detune }: BiquadFilterNode | OscillatorNode): void {
  frequency.automationRate = detune.automationRate = 'k-rate';
}

export function filter(ctx: BaseAudioContext, type: BiquadFilterType, frequency: number, q: number, out: AudioNode): BiquadFilterNode {
  const node = ctx.createBiquadFilter();
  coarse(node);
  node.type = type;
  node.frequency.value = frequency;
  node.Q.value = q;
  node.connect(out);
  return node;
}

export function tone(ctx: BaseAudioContext, type: OscillatorType | PeriodicWave, frequency: number, ...outs: (AudioNode | AudioParam)[]): OscillatorNode {
  const node = ctx.createOscillator();
  coarse(node);
  if (typeof type === 'string') node.type = type as OscillatorType;
  else node.setPeriodicWave(type);
  node.frequency.value = frequency;
  for (const out of outs) node.connect(out as AudioNode);
  return node;
}

// 素材を繰り返し鳴らす。始める所をずらして、同じ素材を使う音どうしがそろわないようにする
export function loop({ ctx, rand }: Kit, buffer: AudioBuffer, rate: number, ...outs: (AudioNode | AudioParam)[]): AudioBufferSourceNode {
  const node = ctx.createBufferSource();
  node.buffer = buffer;
  node.loop = true;
  node.playbackRate.value = rate;
  for (const out of outs) node.connect(out as AudioNode);
  node.start(0, rand() * buffer.duration);
  return node;
}

// 値を param に加え続ける、ゆっくりした揺れ。speed 1 で、1秒あまりの間隔で揺れる
export function sway(kit: Kit, param: AudioParam, depth: number, speed = 1): void {
  loop(kit, kit.drift, speed / 10, gain(kit.ctx, depth, param));
}

// 毎コマ渡される値へ、なめらかに近づける。ほとんど変わらない間は何もしない
export class Glide {
  private readonly ctx: BaseAudioContext;
  private readonly param: AudioParam;
  private readonly time: number;
  private goal: number;

  constructor(ctx: BaseAudioContext, param: AudioParam, time = 0.08) {
    this.ctx = ctx;
    this.param = param;
    this.time = time;
    this.goal = param.value;
  }

  to(value: number): void {
    if (!(Math.abs(value - this.goal) > Math.abs(this.goal) * 0.01 + 1e-5)) return; // 数でない値も、ここで無視する
    this.goal = value;
    this.param.setTargetAtTime(value, this.ctx.currentTime, this.time);
  }
}

// 一度だけ鳴る音の、大きさの変わり方。attack で立ち上がり、decay で約20分の1まで弱まる
export interface Shape {
  at: number;
  level: number;
  attack: number;
  decay: number;
}

function shaped(ctx: BaseAudioContext, { at, level, attack, decay }: Shape, source: AudioScheduledSourceNode, outs: AudioNode[]): GainNode {
  const node = gain(ctx, 0, ...outs);
  node.gain.setValueAtTime(0, at);
  node.gain.linearRampToValueAtTime(level, at + attack);
  node.gain.setTargetAtTime(0, at + attack, decay / 3);
  source.start(at);
  source.stop(at + attack + decay * 3);
  return node;
}

// 高さのある音を1つ鳴らす。from から to へ高さを変えられる
export function ping(ctx: BaseAudioContext, type: OscillatorType | PeriodicWave, from: number, to: number, shape: Shape, ...outs: AudioNode[]): void {
  const source = tone(ctx, type, from);
  source.connect(shaped(ctx, shape, source, outs));
  if (to === from) return;
  source.frequency.setValueAtTime(from, shape.at);
  source.frequency.exponentialRampToValueAtTime(to, shape.at + shape.attack + shape.decay);
}

// 雑音を1つ鳴らす。通す高さを from から to へ動かせる
export function burst(kit: Kit, type: BiquadFilterType, from: number, to: number, q: number, shape: Shape, ...outs: AudioNode[]): void {
  const { ctx } = kit;
  const source = ctx.createBufferSource();
  source.buffer = kit.noise;
  source.loop = true;
  const pass = filter(ctx, type, from, q, shaped(ctx, shape, source, outs));
  pass.frequency.setValueAtTime(from, shape.at);
  pass.frequency.exponentialRampToValueAtTime(to, shape.at + shape.attack + shape.decay);
  source.connect(pass);
}
