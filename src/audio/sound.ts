import type { Cue } from './cues';
import { Effects } from './effects';
import type { Flight } from './effects';
import { Music } from './music';
import type { MoodName } from './score';
import { createKit, createReverb, gain, Glide } from './synth';
import type { Bus } from './synth';

// ============================================================
// 音の出口(FR-50〜52)。BGMと効果音を混ぜ、音量と、鳴らすか止めるかを受け持つ
//  - ブラウザは、画面かキーが押されるまで音を出させない。初めて押されたときに合成を始める
//  - 切ってある間、ツアーの一時停止中、ほかのタブを見ている間は、合成ごと止める
// ============================================================

export interface SoundSettings {
  on: boolean;
  music: number;   // 音量 0..100
  effects: number;
}

const STORE = 'cosmoliner.sound';
const INTERVAL = 0.05; // 音を今の様子に合わせ直す間隔(秒)。毎コマ行うほどの差は聞き取れない
const FADE = 0.05;     // 止める前と鳴らし始めに、ぷつっと鳴らないよう音をなだらかにする速さ(秒)

function load(): SoundSettings {
  const settings = { on: true, music: 70, effects: 70 };
  try {
    return { ...settings, ...JSON.parse(localStorage.getItem(STORE) ?? '{}') };
  } catch {
    return settings; // 保存が禁じられているブラウザでは、毎回同じ設定で始める
  }
}

interface Rack {
  ctx: AudioContext;
  music: Music;
  effects: Effects;
  volume: Record<'music' | 'effects', (v: number) => void>;
  master: Glide;
}

export class Sound {
  settings: Readonly<SoundSettings> = load();
  private rack: Rack | null = null;
  private held = false;
  private timer = 0;
  private due = 0;

  constructor() {
    for (const type of ['pointerup', 'touchend', 'keydown'] as const) {
      window.addEventListener(type, () => { if (this.rack?.ctx.state !== 'running') this.wake(); });
    }
    document.addEventListener('visibilitychange', () => this.settle());
    window.addEventListener('click', (e) => {
      if (e.target instanceof Element && e.target.closest('button, summary')) this.play('tap');
    }, true);
  }

  set(change: Partial<SoundSettings>): void {
    this.settings = { ...this.settings, ...change };
    try {
      localStorage.setItem(STORE, JSON.stringify(this.settings));
    } catch { /* 保存できなくても、今回の設定は効く */ }
    this.rack?.volume.music(this.settings.music);
    this.rack?.volume.effects(this.settings.effects);
    this.wake();
  }

  // 一時停止中は true にする
  hold(on: boolean): void {
    if (on === this.held) return;
    this.held = on;
    this.settle();
  }

  update(mood: MoodName, flight: Flight): void {
    const { rack } = this;
    if (!rack || rack.ctx.state !== 'running' || rack.ctx.currentTime < this.due) return;
    this.due = rack.ctx.currentTime + INTERVAL;
    rack.music.update(mood, flight.depth > 0 ? 800 + 1000 * Math.exp(-flight.depth / 150) : 18000); // 水の中では、こもって聞こえる
    rack.effects.update(flight);
  }

  play(cue: Cue): void {
    if (this.wanted) this.rack?.effects.play(cue);
  }

  private get wanted(): boolean {
    return this.settings.on && !this.held && !document.hidden;
  }

  private wake(): void {
    if (this.wanted) this.rack ??= this.open();
    this.settle();
  }

  private settle(): void {
    if (!this.rack) return;
    const { ctx, master } = this.rack;
    window.clearTimeout(this.timer);
    if (this.wanted) {
      ctx.resume().catch(() => {}); // 電話の間などは断られる。次に画面が押されたときに、また試みる
      master.to(1);
    } else {
      master.to(0);
      this.timer = window.setTimeout(() => { ctx.suspend().catch(() => {}); }, FADE * 6000);
    }
  }

  private open(): Rack {
    const ctx = new AudioContext({ latencyHint: 'balanced' });
    const kit = createKit(ctx);
    // 音が重なって大きくなりすぎたときだけ抑える
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.2;
    limiter.connect(ctx.destination);
    const master = gain(ctx, 0, limiter);
    const reverb = createReverb(kit);
    reverb.connect(master);
    const channel = (): [Bus, (v: number) => void] => {
      const bus = { dry: gain(ctx, 0, master), wet: gain(ctx, 0, reverb) };
      const levels = [new Glide(ctx, bus.dry.gain), new Glide(ctx, bus.wet.gain)];
      return [bus, (v) => { for (const level of levels) level.to((v / 100) ** 2); }];
    };
    const [forMusic, music] = channel();
    const [forEffects, effects] = channel();
    music(this.settings.music);
    effects(this.settings.effects);
    return { ctx, music: new Music(kit, forMusic), effects: new Effects(kit, forEffects), volume: { music, effects }, master: new Glide(ctx, master.gain, FADE) };
  }
}
