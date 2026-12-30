import { SCORE } from './score';
import type { Mood, MoodName } from './score';
import { burst, filter, gain, Glide, ping, tone } from './synth';
import type { Bus, Kit } from './synth';

// ============================================================
// BGMの演奏(FR-50)。譜面(score.ts)を、少し先の分まで予約しながら鳴らす
//  - 場面が変わると、鳴っている和音を弱めながら、次の場面の頭から弾き始める
// ============================================================

const AHEAD = 0.3; // 何秒先まで予約しておくか。描画が一瞬止まっても、曲は途切れない

// 1音あたりの大きさ
const PAD = 0.036;
const BASS = 0.1;
const PLUCK = 0.12;
const BELL = 0.075;
const LEAD = 0.09;
const DRUM = 0.24;

const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// 音の名前(C#4 など)を周波数に直す
function pitch(name: string): number {
  const note = STEPS[name[0]] + (name[1] === '#' ? 1 : 0) + 12 * Number(name.at(-1));
  return 440 * 2 ** ((note - 57) / 12);
}

// 倍音の強さの並びから、音色を作る
function timbre(ctx: BaseAudioContext, partials: number[]): PeriodicWave {
  const imag = Float32Array.from([0, ...partials]);
  return ctx.createPeriodicWave(new Float32Array(imag.length), imag);
}

// 鳴らしている和音
interface Held {
  env: GainNode;
  voices: OscillatorNode[];
}

export class Music {
  private readonly kit: Kit;
  private readonly pads: { left: AudioNode; right: AudioNode };
  private readonly bright: Glide;
  private readonly muffle: Glide;
  private readonly body: BiquadFilterNode; // 全体の出口。水の中などで、音をこもらせる
  private readonly strings: PeriodicWave;
  private readonly glass: PeriodicWave;
  private readonly low: PeriodicWave;
  private readonly vibrato: GainNode;
  private mood: Mood | null = null;
  private beat = 0;  // 場面の頭からの拍数
  private next = 0;  // 次の拍を鳴らす時刻
  private held: Held[] = [];

  constructor(kit: Kit, bus: Bus) {
    const { ctx } = kit;
    this.kit = kit;
    this.body = filter(ctx, 'lowpass', 18000, 0.5, bus.dry);
    this.body.connect(bus.wet);
    this.muffle = new Glide(ctx, this.body.frequency, 0.25);
    const soft = filter(ctx, 'lowpass', 900, 0.4, this.body);
    this.bright = new Glide(ctx, soft.frequency, 1.2);
    const side = (pan: number): AudioNode => {
      const node = ctx.createStereoPanner();
      node.pan.value = pan;
      node.connect(soft);
      return node;
    };
    this.pads = { left: side(-0.7), right: side(0.7) };
    this.strings = timbre(ctx, [1, 0.5, 0.36, 0.24, 0.17, 0.12, 0.09, 0.07, 0.05, 0.04, 0.03, 0.02]);
    this.glass = timbre(ctx, [1, 0.12, 0.24, 0.03, 0.09, 0, 0.04]);
    this.low = timbre(ctx, [1, 0.7, 0.45, 0.28, 0.16, 0.09]); // 低い音の出ないスピーカーでも、倍音で聞こえるようにする
    this.vibrato = gain(ctx, 7);
    tone(ctx, 'sine', 5.1, this.vibrato).start();
  }

  // cutoff は、これより高い音を抑える高さ(Hz)
  update(name: MoodName, cutoff: number): void {
    const { ctx } = this.kit;
    const now = ctx.currentTime;
    this.muffle.to(cutoff);
    const mood: Mood = SCORE[name];
    if (mood !== this.mood) {
      this.release(now);
      this.mood = mood;
      this.beat = 0;
      this.next = now + 0.03;
      this.bright.to(mood.bright);
    }
    this.next = Math.max(this.next, now); // しばらく呼ばれなかった間の分は、まとめて鳴らさない
    while (this.next < now + AHEAD) {
      this.play(mood, this.beat, this.next);
      this.beat++;
      this.next += mood.beat;
    }
  }

  private release(now: number): void {
    for (const { env, voices } of this.held) {
      env.gain.cancelScheduledValues(now);
      env.gain.setTargetAtTime(0, now, 0.7);
      for (const voice of voices) voice.stop(now + 5);
    }
    this.held = [];
  }

  // 1拍ぶんを予約する
  private play(mood: Mood, beat: number, at: number): void {
    const { rand } = this.kit;
    const { hold, chords, pluck, bell, tune, drum } = mood;
    const cycle = hold * chords.length;
    const notes = chords[Math.floor(beat / hold) % chords.length].split(' ').map(pitch);
    const upper = notes.slice(1);

    if (beat % hold === 0) this.chord(notes, at, hold * mood.beat, mood);

    if (pluck) {
      for (let i = 0; i < pluck.steps; i++) {
        const step = beat * pluck.steps + i;
        if (step % 4 !== 0 && rand() < 0.14) continue; // ときどき休んで、機械的に聞こえないようにする
        const order = [0, 2, 1, 3, 2, 4, 3, 1][step % 8] % upper.length;
        this.pluck(upper[order] * 2, at + (i / pluck.steps) * mood.beat, pluck.level * (step % 4 === 0 ? 1 : 0.7), mood.beat / pluck.steps);
      }
    }
    if (bell && beat % hold !== 0 && rand() < bell.chance) {
      this.bell(upper[1 + Math.floor(rand() * (upper.length - 1))] * (rand() < 0.4 ? 4 : 2), at, bell.level * (0.6 + 0.4 * rand()));
    }
    if (tune && Math.floor(beat / cycle) % tune.every === tune.every - 1) {
      for (const [start, length, name] of tune.notes) {
        if (start !== beat % cycle) continue;
        if (tune.voice === 'bell') this.bell(pitch(name), at, tune.level);
        else this.lead(pitch(name), at, length * mood.beat, tune.level);
      }
    }
    if (drum) {
      for (let i = 0; i < 2; i++) this.drum(drum.steps[(beat * 2 + i) % drum.steps.length], at + (i / 2) * mood.beat, drum.level);
    }
  }

  private chord([root, ...upper]: number[], at: number, length: number, { pad, bass }: Mood): void {
    const { ctx } = this.kit;
    const rise = Math.min(0.55, length * 0.16);
    const end = at + length;
    const sustain = (level: number, attack: number, fall: number): GainNode => {
      const env = gain(ctx, 0);
      env.gain.setTargetAtTime(level, at, attack);
      env.gain.setTargetAtTime(0, end, fall);
      return env;
    };
    const add = (env: GainNode, voices: OscillatorNode[], fall: number): void => {
      for (const voice of voices) {
        voice.start(at);
        voice.stop(end + fall * 8);
      }
      this.held.push({ env, voices });
    };
    for (const [out, detune] of [[this.pads.left, -5], [this.pads.right, 5]] as const) {
      const env = sustain(PAD * pad, rise, rise);
      env.connect(out);
      add(env, upper.map((hz) => {
        const voice = tone(ctx, this.strings, hz, env);
        voice.detune.value = detune;
        return voice;
      }), rise);
    }
    const env = sustain(BASS * bass, 0.05, 0.25);
    env.connect(this.body);
    add(env, [tone(ctx, this.low, root, env)], 0.25);
    this.held = this.held.slice(-6); // 鳴り終わったものは忘れる
  }

  private pluck(hz: number, at: number, level: number, gap: number): void {
    const { ctx } = this.kit;
    ping(ctx, this.glass, hz, hz, { at, level: PLUCK * level, attack: 0.006, decay: 0.45 }, this.body);
    // こだまを1つ付ける
    ping(ctx, this.glass, hz, hz, { at: at + gap * 1.5, level: PLUCK * level * 0.32, attack: 0.01, decay: 0.4 }, this.body);
  }

  private bell(hz: number, at: number, level: number): void {
    const { ctx } = this.kit;
    for (const [ratio, loud, decay] of [[1, 1, 2.4], [2.002, 0.35, 1.3], [3.01, 0.16, 0.7], [4.2, 0.07, 0.3]]) {
      ping(ctx, 'sine', hz * ratio, hz * ratio, { at, level: BELL * level * loud, attack: 0.004, decay }, this.body);
    }
  }

  private lead(hz: number, at: number, length: number, level: number): void {
    const { ctx } = this.kit;
    const env = gain(ctx, 0, filter(ctx, 'lowpass', 2400, 0.5, this.body));
    env.gain.setTargetAtTime(LEAD * level, at, 0.09);
    env.gain.setTargetAtTime(0, at + length * 0.92, 0.16);
    for (const detune of [-6, 6]) {
      const voice = tone(ctx, this.strings, hz, env);
      voice.detune.value = detune;
      this.vibrato.connect(voice.detune);
      voice.start(at);
      voice.stop(at + length + 1.5);
    }
  }

  private drum(step: string, at: number, level: number): void {
    const { ctx } = this.kit;
    if (step === 'X' || step === 'x') {
      ping(ctx, 'sine', 118, 46, { at, level: DRUM * level * (step === 'X' ? 1 : 0.55), attack: 0.004, decay: 0.42 }, this.body);
    } else if (step === '-') {
      burst(this.kit, 'highpass', 6500, 7500, 0.7, { at, level: 0.022 * level, attack: 0.002, decay: 0.05 }, this.body);
    }
  }
}
