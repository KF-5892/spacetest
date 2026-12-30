import { burst, ping } from './synth';
import type { Bus, Kit } from './synth';

// ============================================================
// 出来事に合わせて、一度だけ鳴らす音(FR-51)
// ============================================================

export type Cue =
  | 'tap'    // ボタンを押した
  | 'navi'   // 案内の字幕が出た
  | 'alert'  // 注意を促す字幕が出た
  | 'count'  // ワープまでの秒読み
  | 'jump'   // ワープに入った
  | 'arrive' // ワープを抜けた
  | 'splash' // 水面を抜けた
  | 'finish'; // ツアーが終わった

export const CUES: Record<Cue, (kit: Kit, bus: Bus, at: number) => void> = {
  tap({ ctx }, { dry }, at) {
    ping(ctx, 'sine', 1400, 1050, { at, level: 0.07, attack: 0.002, decay: 0.06 }, dry);
  },
  // 無線がつながる短い雑音のあとに、2つの音。どちらの高さも、ツアーで流れるどの調にも合う
  navi(kit, { dry, wet }, at) {
    burst(kit, 'bandpass', 1900, 1900, 1.2, { at, level: 0.08, attack: 0.004, decay: 0.05 }, dry);
    ping(kit.ctx, 'sine', 880, 880, { at: at + 0.07, level: 0.08, attack: 0.005, decay: 0.28 }, dry, wet);
    ping(kit.ctx, 'sine', 1318.5, 1318.5, { at: at + 0.19, level: 0.08, attack: 0.005, decay: 0.42 }, dry, wet);
  },
  alert({ ctx }, { dry, wet }, at) {
    [987.8, 830.6].forEach((hz, i) => {
      ping(ctx, 'sine', hz, hz, { at: at + i * 0.42, level: 0.1, attack: 0.004, decay: 0.8 }, dry, wet);
      ping(ctx, 'sine', hz * 2, hz * 2, { at: at + i * 0.42, level: 0.02, attack: 0.004, decay: 0.4 }, dry, wet);
    });
  },
  count({ ctx }, { dry, wet }, at) {
    ping(ctx, 'triangle', 659.3, 659.3, { at, level: 0.17, attack: 0.004, decay: 0.2 }, dry, wet);
  },
  jump(kit, { dry, wet }, at) {
    ping(kit.ctx, 'sine', 150, 34, { at, level: 0.5, attack: 0.01, decay: 1.5 }, dry);
    burst(kit, 'bandpass', 300, 5200, 0.7, { at, level: 0.32, attack: 0.25, decay: 1.1 }, dry, wet);
  },
  arrive(kit, { dry, wet }, at) {
    burst(kit, 'lowpass', 6500, 160, 0.6, { at, level: 0.3, attack: 0.015, decay: 1.6 }, dry, wet);
    ping(kit.ctx, 'sine', 95, 38, { at, level: 0.45, attack: 0.01, decay: 1.2 }, dry);
    [1318.5, 1661.2, 1975.5, 2637].forEach((hz, i) => {
      ping(kit.ctx, 'sine', hz, hz, { at: at + 0.12 + i * 0.09, level: 0.03, attack: 0.01, decay: 1.4 }, dry, wet);
    });
  },
  splash(kit, { dry, wet }, at) {
    burst(kit, 'bandpass', 2600, 320, 0.5, { at, level: 0.5, attack: 0.02, decay: 0.9 }, dry, wet);
    ping(kit.ctx, 'sine', 110, 45, { at, level: 0.3, attack: 0.01, decay: 0.4 }, dry);
  },
  finish({ ctx }, { dry, wet }, at) {
    [587.3, 740, 880, 1174.7].forEach((hz, i) => {
      ping(ctx, 'sine', hz, hz, { at: at + i * 0.16, level: 0.08, attack: 0.005, decay: 1.2 }, dry, wet);
    });
  },
};
