import type { Nearby } from '../world/surface';
import { CUES } from './cues';
import type { Cue } from './cues';
import { filter, gain, Glide, loop, sway, tone } from './synth';
import type { Bus, Kit } from './synth';

// ============================================================
// 鳴り続ける効果音(FR-51)。飛び方と周りの様子から、大きさと音色を毎コマ決める
//  - 宇宙と月には空気がないので、外の音はしない。船体を伝わるエンジンの響きだけが聞こえる
//  - 火星の風、塵旋風、サンゴ礁、噴出孔の音は、実際の録音の調査に合わせる。根拠は docs/03_surface-objects.md
// ============================================================

// 音を決めるのに要る、今の飛行の様子。強さや割合はどれも 0..1
export interface Flight {
  flying: boolean;  // ロビーでは false
  thrust: number;   // エンジンの噴かし具合
  speed: number;    // その場の最高速に対する速さ
  charge: number;   // ワープのチャージ
  warp: number;     // ワープの濃さ
  entry: number;    // 大気へ突っ込む激しさ
  air: number;      // 外の空気の濃さ。宇宙と月は0、火星は薄く、地球は1
  altitude: number; // 地面や海面からの高さ(m)
  depth: number;    // 水の深さ(m)。水の外では0
  near: Nearby;
}

interface Voice {
  echo?: number; // 残響に送る割合
  level(f: Flight): number;
  build(kit: Kit, out: AudioNode): (f: Flight) => void; // 戻り値は、音色を今の様子に合わせる
}

const still = (): void => {};

// 短い音をばらばらに散らした素材。端を越えた分は頭へ回すので、繰り返しても切れ目が出ない
function sprinkle({ ctx, rand }: Kit, seconds: number, rate: number, count: number, length: number, grain: (t: number, seed: number) => number): AudioBuffer {
  const buffer = ctx.createBuffer(2, seconds * rate, rate);
  const [left, right] = [buffer.getChannelData(0), buffer.getChannelData(1)];
  for (let n = 0; n < count; n++) {
    const start = Math.floor(rand() * left.length);
    const pan = rand();
    const level = rand() ** 3;
    const seed = rand();
    for (let i = 0; i < length * rate; i++) {
      const k = (start + i) % left.length;
      const v = level * grain(i / rate, seed);
      left[k] += v * (1 - pan);
      right[k] += v * pan;
    }
  }
  return buffer;
}

const sine = (hz: number, t: number): number => Math.sin(2 * Math.PI * hz * t);

// 船体を伝わるエンジンの響き。高さのはっきりした音にするとBGMの和音と濁るので、雑音の一部を取り出した、低いうなりにする
const engine: Voice = {
  level: (f) => (f.flying ? 0.55 + 0.45 * f.thrust : 0),
  build(kit, out) {
    const { ctx } = kit;
    // 低い音ほど雑音をゆっくり流す。繰り返しの間隔が長く、互いにずれるので、同じ強弱の繰り返しに気づきにくい
    const bands = [[1, 2.5, 1.5, 0.37], [2.3, 2, 0.7, 0.53], [5.5, 0.9, 0.16, 0.8]].map(([ratio, q, level, rate]) => {
      const band = filter(ctx, 'bandpass', 50 * ratio, q, gain(ctx, level, out));
      loop(kit, kit.noise, rate, band);
      return { ratio, pitch: new Glide(ctx, band.frequency, 0.3) };
    });
    return (f) => {
      const hz = (f.depth > 0 ? 42 : 52) * (1 + 0.5 * f.speed + 0.3 * f.thrust);
      for (const { ratio, pitch } of bands) pitch.to(hz * ratio);
    };
  },
};

// 噴射の勢い
const jet: Voice = {
  level: (f) => (f.flying ? 0.02 + 0.13 * f.thrust ** 2 : 0),
  build(kit, out) {
    const body = filter(kit.ctx, 'lowpass', 400, 0.6, filter(kit.ctx, 'highpass', 90, 0.5, out));
    const open = new Glide(kit.ctx, body.frequency, 0.12);
    loop(kit, kit.noise, 1, body);
    return (f) => open.to((f.depth > 0 ? 260 : 420) + 900 * f.thrust);
  },
};

// 風を切る音。火星の風は300Hzより低い音が主で、地球よりこもって小さい。小さなスピーカーでも聞こえるよう、もう少し高い音まで残す
const wind: Voice = {
  level: (f) => (f.depth > 0 ? 0 : f.air * (0.05 + 0.3 * f.speed) * (0.65 + 0.35 * Math.exp(-f.altitude / 60))),
  build(kit, out) {
    const gust = gain(kit.ctx, 0.75, out);
    sway(kit, gust.gain, 0.4);
    const body = filter(kit.ctx, 'lowpass', 600, 0.9, gust);
    sway(kit, body.detune, 700, 0.8);
    const open = new Glide(kit.ctx, body.frequency, 0.3);
    loop(kit, kit.noise, 0.7, filter(kit.ctx, 'highpass', 70, 0.5, body));
    return (f) => open.to((250 + 900 * f.air) * (0.7 + 0.9 * f.speed));
  },
};

// 大気に突っ込むときの、機体をゆさぶる轟音
const entry: Voice = {
  echo: 0.3,
  level: (f) => 0.4 * f.entry ** 1.5,
  build(kit, out) {
    const shake = gain(kit.ctx, 0.7, out);
    sway(kit, shake.gain, 0.45, 6);
    const body = filter(kit.ctx, 'lowpass', 300, 0.7, shake);
    const open = new Glide(kit.ctx, body.frequency, 0.15);
    loop(kit, kit.noise, 0.6, body);
    return (f) => open.to(220 + 900 * f.entry);
  },
};

// ワープの前に、力をためていく音
const charge: Voice = {
  echo: 0.5,
  level: (f) => 0.13 * f.charge ** 1.6,
  build(kit, out) {
    const { ctx } = kit;
    const pulse = gain(ctx, 0.6, out);
    const beat = tone(ctx, 'sine', 3, gain(ctx, 0.4, pulse.gain));
    const body = filter(ctx, 'lowpass', 400, 2, pulse);
    const low = tone(ctx, 'sawtooth', 82, gain(ctx, 0.5, body));
    const high = tone(ctx, 'sawtooth', 82, gain(ctx, 0.5, body));
    high.detune.value = 9;
    for (const osc of [beat, low, high]) osc.start();
    loop(kit, kit.noise, 1, gain(ctx, 0.5, body));
    const pace = new Glide(ctx, beat.frequency);
    const open = new Glide(ctx, body.frequency);
    const pitches = [low, high].map((osc) => new Glide(ctx, osc.frequency));
    return (f) => {
      pace.to(3 + 13 * f.charge);
      open.to(300 + 3200 * f.charge ** 2);
      for (const pitch of pitches) pitch.to(82.4 * 2 ** (2 * f.charge)); // 2オクターブ上がる
    };
  },
};

// ワープのトンネルを流れる音
const tunnel: Voice = {
  echo: 0.4,
  level: (f) => 0.2 * f.warp,
  build(kit, out) {
    const { ctx } = kit;
    const body = filter(ctx, 'bandpass', 900, 0.9, out);
    sway(kit, body.detune, 1100, 2.5);
    loop(kit, kit.noise, 1, body);
    tone(ctx, 'sine', 41.2, gain(ctx, 0.5, out)).start();
    tone(ctx, 'sine', 82.9, gain(ctx, 0.35, out)).start();
    return still;
  },
};

// 寄せては返す波の音
const surf: Voice = {
  level: (f) => (f.depth > 0 ? 0 : 0.2 * (f.near.waves ?? 0) * Math.exp(-f.altitude / 80)),
  build(kit, out) {
    const swell = gain(kit.ctx, 0.55, out);
    sway(kit, swell.gain, 0.45, 0.35);
    const body = filter(kit.ctx, 'bandpass', 620, 0.4, swell);
    sway(kit, body.detune, 600, 0.35);
    loop(kit, kit.noise, 1, body);
    return still;
  },
};

// 水の中の、低くこもった響き。速く進むほど、水の流れる音が強まる
const water: Voice = {
  level: (f) => (f.depth > 0 ? 0.16 + 0.16 * f.speed : 0),
  build(kit, out) {
    const body = filter(kit.ctx, 'lowpass', 200, 0.7, out);
    sway(kit, body.detune, 500, 0.6);
    const open = new Glide(kit.ctx, body.frequency, 0.3);
    loop(kit, kit.noise, 0.43, body);
    return (f) => open.to((190 + 380 * f.speed) * (0.6 + 0.4 * Math.exp(-f.depth / 200)));
  },
};

const bubbles: Voice = {
  echo: 0.25,
  level: (f) => (f.depth > 0 ? (0.05 + 0.3 * f.speed) * Math.exp(-f.depth / 160) : 0),
  build(kit, out) {
    loop(kit, sprinkle(kit, 9, 16000, 120, 0.07, (t, seed) => sine((350 + 900 * seed) * (1 + 3 * t), t) * Math.exp(-45 * t) * Math.min(1, 400 * t)), 1, out);
    return still;
  },
};

// サンゴ礁。テッポウエビのはさみが鳴らす高い音が絶えず続き、ときどき魚が低くうなる
const reef: Voice = {
  echo: 0.2,
  level: (f) => (f.depth > 0 ? 0.55 * (f.near.reef ?? 0) : 0),
  build(kit, out) {
    const { ctx } = kit;
    loop(kit, sprinkle(kit, 8, 24000, 600, 0.004, (t, seed) => sine(2500 + 6000 * seed, t) * Math.exp(-1500 * t)), 1, gain(ctx, 0.8, out));
    loop(kit, sprinkle(kit, 19, 8000, 22, 0.4, (t, seed) => sine(110 + 170 * seed, t) * Math.max(0, sine(18 + 14 * seed, t)) * Math.sin(Math.PI * t / 0.4)), 1, gain(ctx, 0.35, out));
    return still;
  },
};

// 熱水噴出孔。500Hzより低い響きに、筒が笛のように鳴る低いうなりが混じる
const vent: Voice = {
  level: (f) => 0.5 * (f.near.vent ?? 0),
  build(kit, out) {
    const { ctx } = kit;
    loop(kit, kit.noise, 0.4, filter(ctx, 'lowpass', 420, 0.7, gain(ctx, 0.5, out)));
    for (const [hz, level, rate] of [[67, 2.2, 0.31], [113, 1.8, 0.47], [205, 1.2, 0.59]]) loop(kit, kit.noise, rate, filter(ctx, 'bandpass', hz, 9, gain(ctx, level, out)));
    return still;
  },
};

// 街のざわめき。遠くの車の低い響きが重なり、ときどき近くを通り過ぎる
const town: Voice = {
  echo: 0.15,
  level: (f) => 0.3 * (f.near.town ?? 0),
  build(kit, out) {
    const { ctx } = kit;
    const far = gain(ctx, 0.7, out);
    sway(kit, far.gain, 0.2, 0.3);
    loop(kit, kit.noise, 0.5, filter(ctx, 'highpass', 60, 0.5, filter(ctx, 'lowpass', 480, 0.5, far)));
    loop(kit, sprinkle(kit, 27, 8000, 12, 4, (t, seed) => {
      const hz = (62 + 50 * seed) * (1.06 - 0.03 * t); // 遠ざかるほど、低く聞こえる
      return (sine(hz, t) + 0.7 * sine(2.02 * hz, t) + 0.5 * sine(3.05 * hz, t)) * Math.sin((Math.PI * t) / 4) ** 4;
    }), 1, gain(ctx, 0.12, out));
    return still;
  },
};

// 火山島の火口から、湯気の噴き出す音
const crater: Voice = {
  level: (f) => (f.depth > 0 ? 0 : 0.22 * (f.near.crater ?? 0)),
  build(kit, out) {
    const puff = gain(kit.ctx, 0.7, out);
    sway(kit, puff.gain, 0.35, 0.7);
    loop(kit, kit.noise, 1, filter(kit.ctx, 'lowpass', 800, 0.6, filter(kit.ctx, 'highpass', 120, 0.5, puff)));
    return still;
  },
};

// 塵旋風。渦の壁では風がうなり、巻き上げられた砂粒が機体に当たる
const devil: Voice = {
  level: (f) => f.near.devil ?? 0,
  build(kit, out) {
    const { ctx } = kit;
    const howl = gain(ctx, 0.9, out);
    sway(kit, howl.gain, 0.5, 3);
    const body = filter(ctx, 'lowpass', 240, 2, howl);
    sway(kit, body.detune, 900, 2.2);
    loop(kit, kit.noise, 0.45, body);
    loop(kit, sprinkle(kit, 5, 16000, 450, 0.006, (t, seed) => sine(2000 + 2000 * seed, t) * Math.exp(-900 * t)), 1, gain(ctx, 0.4, out));
    return still;
  },
};

const VOICES = [engine, jet, wind, entry, charge, tunnel, surf, water, bubbles, reef, vent, crater, town, devil];

const AUDIBLE = 0.0015; // これより小さい音は鳴らさない

// 1つの音の鳴らし役。初めて要るときに組み立て、静かな間は出口から外して計算もさせない
class Player {
  private readonly voice: Voice;
  private readonly kit: Kit;
  private readonly bus: Bus;
  private made: { out: GainNode; level: Glide; tune: (f: Flight) => void } | null = null;
  private joined = false;
  private heard = 0; // 最後に鳴っていた時刻

  constructor(voice: Voice, kit: Kit, bus: Bus) {
    this.voice = voice;
    this.kit = kit;
    this.bus = bus;
  }

  update(f: Flight): void {
    const { voice, kit, bus } = this;
    const level = voice.level(f);
    const now = kit.ctx.currentTime;
    if (level < AUDIBLE) {
      if (!this.made || !this.joined) return;
      this.made.level.to(0);
      if (now - this.heard < 1.5) return;
      this.made.out.disconnect();
      this.joined = false;
      return;
    }
    this.heard = now;
    if (!this.made) {
      const out = gain(kit.ctx, 0);
      this.made = { out, level: new Glide(kit.ctx, out.gain, 0.12), tune: voice.build(kit, out) };
    }
    if (!this.joined) {
      this.made.out.connect(bus.dry);
      if (voice.echo) this.made.out.connect(gain(kit.ctx, voice.echo, bus.wet));
      this.joined = true;
    }
    this.made.level.to(level);
    this.made.tune(f);
  }
}

export class Effects {
  private readonly kit: Kit;
  private readonly bus: Bus;
  private readonly players: Player[];
  private submerged = false;

  constructor(kit: Kit, bus: Bus) {
    this.kit = kit;
    this.bus = bus;
    this.players = VOICES.map((voice) => new Player(voice, kit, bus));
  }

  update(f: Flight): void {
    for (const player of this.players) player.update(f);
    const submerged = f.depth > 0;
    if (submerged !== this.submerged && f.air > 0) this.play('splash'); // 水の中から軌道へ戻ったときは、鳴らさない
    this.submerged = submerged;
  }

  play(cue: Cue): void {
    CUES[cue](this.kit, this.bus, this.kit.ctx.currentTime + 0.01);
  }
}
