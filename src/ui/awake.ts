// 触らずに眺めている間に、スマホの画面が自動で消えないようにする
export class Awake {
  private wanted = false;
  private lock: WakeLockSentinel | null = null;
  private settled = Promise.resolve();

  constructor() {
    // ほかのアプリへ移ると解除されるので、戻ったら取り直す
    document.addEventListener('visibilitychange', () => this.settle());
  }

  keep(on: boolean): void {
    if (on === this.wanted) return;
    this.wanted = on;
    this.settle();
  }

  // 頼んでから取れるまで間があるので、1つずつ済ませて、取ったまま忘れるのを防ぐ
  private settle(): void {
    this.settled = this.settled.then(async () => {
      if (!this.wanted) {
        await this.lock?.release();
        this.lock = null;
      } else if (!this.lock || this.lock.released) {
        this.lock = await navigator.wakeLock.request('screen');
      }
    }).catch(() => {}); // 対応していないブラウザや、電池の節約中は断られる。画面が消えるだけなので、あきらめる
  }
}
