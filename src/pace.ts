// 描画がコマに間に合わない間だけ解像度を下げ、余裕が戻れば上げる。
// どこまで上げられるかは試さないと分からないので、1段上げてみて、間に合わなければ戻す。
// 頂点の計算や、30コマ/秒に制限された画面が遅さの原因なら、下げても速くならないので元に戻す

const SCALES = [1, 0.85, 0.72, 0.6, 0.5];
const SLOW = 1 / 48;      // 1コマの平均がこれより長ければ、間に合っていない(秒)
const WINDOW = 0.6;       // 平均を取る長さ
const SETTLE = 0.25;      // 解像度を変えた直後の、数えない時間
const PATIENCE = [6, 90]; // 次に上げてみるまでの時間。間に合わないたびに、最短から最長へ倍々に延ばす

export class Pace {
  private level = 0;
  private time = -SETTLE;
  private frames = 0;
  private slow = 0;                 // 間に合っていない状態が続いた回数
  private rest = 0;                 // 次に解像度を変えてよくなるまでの時間
  private patience = PATIENCE[0];
  private trial: { from: number; mean: number } | null = null; // 結果を確かめている変更の、変える前の段と平均

  get scale(): number {
    return SCALES[this.level];
  }

  reset(): void {
    this.move(0);
    this.slow = this.rest = 0;
    this.patience = PATIENCE[0];
    this.trial = null;
  }

  // 実際に1コマにかかった時間を渡す
  tick(elapsed: number): void {
    if (elapsed > 1) return; // 別のタブを見ていた間など
    this.time += elapsed;
    if (this.time <= 0) return;
    this.frames++;
    if (this.time < WINDOW) return;
    const mean = this.time / this.frames;
    this.time = this.frames = 0;
    this.rest = Math.max(0, this.rest - WINDOW);

    const { trial } = this;
    this.trial = null;
    if (trial) {
      const lowered = this.level > trial.from;
      const failed = lowered ? mean > trial.mean * 0.93 : mean > SLOW;
      if (failed) this.move(trial.from);
      if (failed && !lowered) this.patience = Math.min(this.patience * 2, PATIENCE[1]);
      this.rest = failed && lowered ? PATIENCE[1] : this.patience;
      return;
    }

    this.slow = mean > SLOW ? this.slow + 1 : 0;
    if (this.slow === 0) {
      if (this.rest === 0 && this.level > 0) this.attempt(this.level - 1, mean);
    } else if (this.slow > 1 && this.level < SCALES.length - 1 && (this.rest === 0 || this.level > 0)) {
      // 画素の数に比例して速くなると見込んで、間に合うはずの所まで一度に下げる
      const wanted = this.scale * Math.sqrt(SLOW / mean);
      const level = SCALES.findIndex((s) => s <= wanted);
      this.attempt(level < 0 ? SCALES.length - 1 : level, mean);
    }
  }

  private attempt(level: number, mean: number): void {
    this.trial = { from: this.level, mean };
    this.slow = 0;
    this.move(level);
  }

  private move(level: number): void {
    this.level = level;
    this.time = -SETTLE;
    this.frames = 0;
  }
}
