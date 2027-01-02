// マウスと指の入力。画面をなぞって向きを変える操作と、指で使う画面上の操縦装置を受け持つ。
// 左手で丸を倒しながら右手で向きを変えられるよう、指ごとに役割を決め、離すまで変えない

const TOUCH_GAIN = 1.8; // 指はマウスほど大きく動かせないので、同じ動きでも大きく向きを変える
const TAP = { slop: 8, time: 300 };          // これより動かさず、短く離したら、たたいたとみなす(px, ミリ秒)
const DOUBLE_TAP = { reach: 40, time: 350 }; // 2回目までのずれと、間隔の上限
const STICK_DEAD = 0.14; // 丸の中央の、触れても動かない範囲(半径比)

export interface ControlCallbacks {
  onLook(dx: number, dy: number): void;
  onTap(x: number, y: number): void; // 景色を、動かさずにたたいた(マウスではクリックした)
  onDoubleTap(): void;
  onStick(x: number, y: number): void; // 丸を倒した向きと深さ。右と前が正で、長さは0..1
  onHold(code: string, down: boolean): void; // ボタンを押したか離したか。同じ働きをするキーの名前で伝える
}

interface Role {
  begin(e: PointerEvent): void;
  move(e: PointerEvent): void;
  end(e: PointerEvent | null): void; // 指を離したのではなく、打ち切られたときは null
}

export class Controls {
  private readonly cb: ControlCallbacks;
  private readonly fingers = new Map<number, Role>(); // 触れている指と、その役割。マウスは1本の指として扱う
  private readonly buttons = document.querySelectorAll<HTMLButtonElement>('#thrusters button');

  constructor(canvas: HTMLElement, cb: ControlCallbacks) {
    this.cb = cb;
    const stick = document.getElementById('stick')!;
    this.assign(canvas, this.looking());
    canvas.addEventListener('dblclick', () => cb.onDoubleTap());
    // 指は、目印の上からなぞり始めることも多い。動かさずに離せば、目印を選んだことになる
    this.assign(document.getElementById('marker-layer')!, this.looking(), true);
    this.assign(stick, this.tilting(stick));
    for (const button of this.buttons) this.assign(button, this.holding(button));

    window.addEventListener('pointermove', (e) => this.fingers.get(e.pointerId)?.move(e));
    window.addEventListener('pointerup', (e) => this.lift(e.pointerId, e));
    window.addEventListener('pointercancel', (e) => this.lift(e.pointerId, null));
    // iOSでは、離したことが上の2つで伝わらない場合がある。触れている指が1本もなくなったら、すべて離したことにする
    for (const type of ['touchend', 'touchcancel'] as const) {
      window.addEventListener(type, (e) => { if (e.touches.length === 0) this.liftAll(); });
    }

    // 押したままの指で、文字の拡大鏡やメニューが出るのを防ぐ(iOSでは、CSSだけでは止められない)
    for (const target of [canvas, stick, ...this.buttons]) {
      target.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    }

    // 最後に使った入力に合わせて、画面上の操縦装置を出し入れする。ペンはPCの板タブレットでも使うので、数えない
    this.setTouch(window.matchMedia('(pointer: coarse)').matches);
    window.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'pen') this.setTouch(e.pointerType === 'touch'); }, true);
    window.addEventListener('keydown', (e) => { if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) this.setTouch(false); }, true); // 欄への入力は、画面のキーボードからのこともある
  }

  get touch(): boolean {
    return document.body.classList.contains('touch');
  }

  // 触れている指をすべて離したことにし、入れたままのボタンも切る
  release(): void {
    this.liftAll();
    for (const button of this.buttons) this.hold(button, false);
  }

  private setTouch(on: boolean): void {
    if (on === this.touch) return;
    document.body.classList.toggle('touch', on);
    if (!on) this.release();
  }

  // target に触れた指に、役割を持たせる
  private assign(target: HTMLElement, role: Role, touchOnly = false): void {
    target.addEventListener('pointerdown', (e) => {
      if (touchOnly && e.pointerType !== 'touch') return;
      if (e.isPrimary) this.liftAll(); // 1本目の指なら、ほかに触れている指はない
      if ([...this.fingers.values()].includes(role)) return; // 1つの役割は、1本の指だけが持つ
      this.fingers.set(e.pointerId, role);
      role.begin(e);
    });
  }

  private lift(id: number, e: PointerEvent | null): void {
    const role = this.fingers.get(id);
    this.fingers.delete(id);
    role?.end(e);
  }

  private liftAll(): void {
    for (const id of [...this.fingers.keys()]) this.lift(id, null);
  }

  // なぞった分だけ向きを変える。指では、たたいただけで向きがずれないよう、はっきり動くまで待つ
  private swiping() {
    let [x, y, since, moving] = [0, 0, 0, false];
    let [x0, y0, still] = [0, 0, false]; // 触れ始めた所と、そこから動いていないか
    const quick = (e: PointerEvent): boolean => still && e.timeStamp - since < TAP.time;
    return {
      begin: (e: PointerEvent): void => {
        [x, y, since, moving] = [e.clientX, e.clientY, e.timeStamp, e.pointerType !== 'touch'];
        [x0, y0, still] = [x, y, true];
      },
      move: (e: PointerEvent): void => {
        const [dx, dy] = [e.clientX - x, e.clientY - y];
        if (Math.hypot(e.clientX - x0, e.clientY - y0) >= TAP.slop) still = false;
        if (!moving && still) return;
        [x, y] = [e.clientX, e.clientY];
        const gain = e.pointerType === 'touch' ? TOUCH_GAIN : 1;
        if (moving) this.cb.onLook(dx * gain, dy * gain);
        moving = true;
      },
      quick,
      tapped: (e: PointerEvent): boolean => e.pointerType === 'touch' && quick(e),
    };
  }

  private looking(): Role {
    const swipe = this.swiping();
    let last = { x: 0, y: 0, time: -Infinity }; // 前にたたいた所
    return {
      ...swipe,
      end: (e) => {
        if (!e || !swipe.quick(e)) return;
        const { clientX: x, clientY: y, timeStamp: time } = e;
        this.cb.onTap(x, y);
        if (!swipe.tapped(e)) return; // マウスの2回押しは、dblclick で受ける
        if (time - last.time < DOUBLE_TAP.time && Math.hypot(x - last.x, y - last.y) < DOUBLE_TAP.reach) this.cb.onDoubleTap();
        last = { x, y, time };
      },
    };
  }

  private tilting(stick: HTMLElement): Role {
    const knob = stick.firstElementChild as HTMLElement;
    const tilt = (e: PointerEvent) => {
      const box = stick.getBoundingClientRect();
      const radius = box.width / 2;
      const x = (e.clientX - box.left) / radius - 1;
      const y = 1 - (e.clientY - box.top) / radius;
      const far = Math.max(Math.hypot(x, y), 1e-6);
      const reach = Math.min(far, 1);
      const push = (Math.max(0, (reach - STICK_DEAD) / (1 - STICK_DEAD)) ** 1.5) / far; // 浅く倒すと、ゆっくり動く
      this.cb.onStick(x * push, y * push);
      const shift = (reach / far) * radius * 0.5;
      knob.style.translate = `${x * shift}px ${-y * shift}px`;
    };
    return {
      begin: tilt,
      move: tilt,
      end: () => {
        knob.style.translate = '';
        this.cb.onStick(0, 0);
      },
    };
  }

  // 押している間だけ効くボタン。押したままなぞると、向きも変えられる
  private holding(button: HTMLButtonElement): Role {
    const swipe = this.swiping();
    let wasOn = false;
    return {
      begin: (e) => {
        swipe.begin(e);
        wasOn = button.classList.contains('on');
        this.hold(button, true);
      },
      move: swipe.move,
      // data-lock のボタンは、短くたたくと入ったままになり、もう一度たたくと切れる
      end: (e) => this.hold(button, 'lock' in button.dataset && !wasOn && e !== null && swipe.tapped(e)),
    };
  }

  private hold(button: HTMLButtonElement, on: boolean): void {
    if (on === button.classList.contains('on')) return;
    button.classList.toggle('on', on);
    this.cb.onHold(button.dataset.key!, on);
  }
}
