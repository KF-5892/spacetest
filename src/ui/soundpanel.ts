import type { Sound } from '../audio/sound';

// 音の入り切りと音量(FR-52)。画面右上のボタンを押すと開く
export class SoundPanel {
  private readonly sound: Sound;
  private readonly root = document.getElementById('sound') as HTMLDetailsElement;
  private readonly on = document.getElementById('sound-on') as HTMLInputElement;

  constructor(sound: Sound) {
    this.sound = sound;
    const { root, on } = this;
    this.show();
    on.addEventListener('change', () => this.toggle());
    for (const name of ['music', 'effects'] as const) {
      const slider = document.getElementById(`sound-${name}`) as HTMLInputElement;
      slider.valueAsNumber = sound.settings[name];
      slider.addEventListener('input', () => sound.set({ [name]: slider.valueAsNumber }));
    }

    // 押したボタンが選ばれたままだと、飛行中の Space で開き閉めしてしまう
    const button = root.querySelector('summary')!;
    button.addEventListener('click', () => button.blur());
    window.addEventListener('pointerdown', (e) => { if (!root.contains(e.target as Node)) this.close(); });
    // 開いている間の Esc は、メニューへ戻らずに、この欄を閉じるだけにする
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape' || !root.open) return;
      this.close();
      e.stopPropagation();
    }, true);
    // 音量を動かすキーで、操縦や一時停止までしてしまわないようにする
    root.addEventListener('keydown', (e) => { if (e.code !== 'KeyV' && e.code !== 'Escape') e.stopPropagation(); });
  }

  toggle(): void {
    this.sound.set({ on: !this.sound.settings.on });
    this.show();
  }

  private close(): void {
    const { root } = this;
    root.open = false;
    // このあとのキーが、見えなくなったつまみに届かないようにする
    if (root.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }

  private show(): void {
    const { on } = this.sound.settings;
    this.on.checked = on;
    this.root.classList.toggle('off', !on);
  }
}
