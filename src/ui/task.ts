import type { Lab, Marks, Notebook, Probe, Read, Scene, Step } from '../labs';
import type { BodyKind } from '../sky/bodies';
import type { Spot } from '../world/charted';
import { draw, make } from './figure';

// ============================================================
// 実習(FR-84)の、測る帯。手順と、いまの読みと、記録のボタンを、景色や図に重ねて出す
//  - 景色では飛行画面の上のほうに、太陽系の地図では、その下の端に置く
//  - 読みが条件に合うまで、記録のボタンは押せない。どうすれば合うかを、言葉で知らせる
// ============================================================

// この画面の外で行うこと。景色の分は main.ts が、太陽系の地図の分は chart.ts が受け持つ
export interface Stage {
  probe(): Omit<Probe, 'date' | 'tab' | 'year'>;
  open(link: string): void;      // リンクの景色を開く
  shift(date: number): void;     // 見ている所を変えずに、日時だけを移す
  rule(from: Spot | null): void; // 測る道具を出し、from があれば、始めの点にする
}
export interface Host extends Stage {
  probe(): Probe;
  look(tab: NonNullable<Scene['tab']>, kind: BodyKind): void; // 太陽系の地図の図を開く
  back(): void;               // 太陽系の地図を閉じて、景色へ戻る
  note(id: string): void;     // その題のノートを開く
  hold(still: boolean): void; // 実際の時間の流れを止める
}

const READ = 0.12;             // いまの値を読み直す間隔(秒)
const [WAIT, AGAIN] = [400, 110]; // 押し続けたとき、くり返し始めるまでと、くり返す間隔(ミリ秒)

// 文の {…|…} を、マウスとキーボードで使うときの言い方と、指で使うときの言い方に分ける
export const spoken = (words: string): (string | HTMLElement)[] =>
  words.split(/\{([^|}]*)\|([^}]*)\}/).map((part, i) => (i % 3 ? make('span', part, i % 3 === 1 ? 'for-keys' : 'for-touch') : part));

export class Task {
  private readonly root = make('section', '', 'hidden');
  private readonly title = make('b');
  private readonly count = make('small');
  private readonly say = make('p', '', 'task-say');
  private readonly needle: SVGElement;
  private readonly now = make('b');
  private readonly why = make('p', '', 'task-why');
  private readonly steps = make('div', '', 'task-steps');
  private readonly main = this.button('', () => this.press(), 'task-main');
  private readonly redo = this.button('測り直す', () => this.measure());
  private readonly line = this.button('線を引き直す', () => this.rule());
  private readonly again = this.button('戻す', () => this.reset());

  private lab: Lab | null = null;
  private step: Step | null = null;
  private i = 0;                     // 手順の番号。記録しない「さらに調べる」では −1
  private done = false;              // この手順を、いま記録したか
  private due = false;               // 景色が整ったら、測る道具を出す
  private to: number | null = null;  // これから移す日時
  private wait = 0;
  private read: Read = { now: '' };
  private shown = '';                // いま書いてある読み
  private holding = 0;

  // onChange は、始めたとき・やめたとき・記録したときに呼ぶ
  constructor(private readonly host: Host, private readonly book: Notebook, private readonly onChange: (recorded: boolean) => void) {
    this.root.id = 'task';
    this.root.setAttribute('aria-label', '実習');
    const head = make('div', '', 'task-head');
    head.append(this.count, this.title);
    const tools = make('div', '', 'task-tools');
    const close = this.button('×', () => this.stop(), 'task-close');
    for (const [button, words] of [[this.again, 'はじめの景色に戻す'], [close, '実習をやめる']] as const) {
      button.title = words;
      button.setAttribute('aria-label', words);
    }
    tools.append(this.again, this.button('ノート', () => this.note()), close);
    const reading = make('p', '', 'task-now');
    this.needle = draw('svg', { viewBox: '-12 -12 24 24', 'aria-hidden': 'true' }, reading);
    draw('path', { d: 'M0 -11L4.5 0H-4.5Z', fill: '#ff8f7a' }, this.needle);
    draw('path', { d: 'M0 11L4.5 0H-4.5Z', fill: '#cfe2ff' }, this.needle);
    reading.append(this.now);
    const acts = make('div', '', 'task-acts');
    acts.append(this.steps, this.redo, this.line, this.main);
    this.root.append(head, tools, this.say, reading, this.why, acts);
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.repeat || e.isComposing || !this.step || !this.root.offsetWidth) return;
      if (!(e.target as Element).closest?.('button, input, textarea, select, a, summary, [tabindex]')) this.press();
    });
    for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, () => window.clearTimeout(this.holding));
    window.addEventListener('pointerdown', () => this.root.classList.add('moved'), true); // 低い画面では、何かを始めたら、手順の説明を、次にすることに替える
  }

  private button(words: string, run: () => void, name = ''): HTMLButtonElement {
    const button = make('button', words, name);
    button.addEventListener('click', () => { button.blur(); run(); });
    return button;
  }

  // 帯を、景色の上か、太陽系の地図の下の端へ移す
  place(charting: boolean): void {
    if (charting) document.getElementById('chart')!.append(this.root);
    else document.getElementById('map')!.before(this.root);
  }

  // 測っている途中の題。記録しない「さらに調べる」では null
  get running(): Lab | null {
    return this.i < 0 ? null : this.lab;
  }

  // lab の、まだ測っていない手順か、i 番目の手順を始める
  begin(lab: Lab, i = this.next(lab, -1)): void {
    this.enter(lab, lab.steps[i], i, false);
  }

  // 記録しない「さらに調べる」を始める
  explore(lab: Lab, step: Step): void {
    this.enter(lab, step, -1, false);
  }

  // ノートを見ている間に、途中だった手順へ戻る
  resume(): void {
    if (!this.step) return;
    const { link, tab, kind } = this.scene(this.step);
    if (link) this.host.back();
    else this.host.look(tab!, kind!);
  }

  stop(): void {
    this.lab = this.step = this.to = null;
    this.root.classList.add('hidden');
    document.body.classList.remove('tasking');
    this.host.hold(false);
    this.onChange(false);
  }

  private note(): void {
    this.host.note(this.lab!.id);
  }

  // i の次に測る手順。なければ −1
  private next(lab: Lab, i: number): number {
    const { marks } = this.book.of(lab);
    const after = marks.findIndex((values, n) => n > i && values === null);
    return after >= 0 ? after : marks.indexOf(null);
  }

  private scene({ scene }: Step): Scene {
    return typeof scene === 'function' ? scene(this.marks) : scene;
  }

  private get marks(): Marks {
    return this.book.of(this.lab!).marks;
  }

  // keep なら、前の手順の景色のまま続ける
  private enter(lab: Lab, step: Step, i: number, keep: boolean): void {
    Object.assign(this, { lab, step, i });
    this.title.textContent = step.name;
    this.count.textContent = i < 0 ? 'さらに調べる' : `${i + 1}/${lab.steps.length}`;
    this.count.title = lab.title;
    this.say.replaceChildren(...spoken(step.say));
    this.steps.replaceChildren(...(step.shifts ?? []).map(([name, by]) => this.stepper(name, by)));
    this.root.classList.remove('hidden', 'moved');
    document.body.classList.add('tasking');
    this.host.hold(true);
    this.onChange(false);
    if (!keep) this.reset();
    else {
      if (step.date !== undefined) this.to = step.date;
      this.due = step.rule !== undefined;
    }
    this.measure();
  }

  // この手順の、はじめの景色にする
  private reset(): void {
    const { step, host } = this;
    if (!step) return;
    const { link, tab, kind, date } = this.scene(step);
    this.to = null;
    if (link) host.open(link);
    else {
      host.look(tab!, kind!);
      if (date !== undefined) this.to = date;
    }
    this.due = step.rule !== undefined;
    this.wait = READ; // 移ったあとの景色が整うのを待つ
  }

  private rule(): void {
    this.due = true;
    this.wait = 0;
  }

  // 測っている途中に戻す
  private measure(): void {
    this.done = false;
    this.shown = '';
    this.read = { now: '' };
    this.dress();
  }

  // 日時を動かすボタン。押し続けると、続けて動く
  private stepper(name: string, by: number): HTMLButtonElement {
    const button = make('button', name);
    const go = () => { this.to = (this.to ?? this.host.probe().date) + by; };
    button.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      const again = () => { go(); this.holding = window.setTimeout(again, AGAIN); };
      go();
      window.clearTimeout(this.holding);
      this.holding = window.setTimeout(again, WAIT);
    });
    button.addEventListener('pointerleave', () => window.clearTimeout(this.holding));
    button.addEventListener('contextmenu', (e) => e.preventDefault()); // 長く押しても、メニューを出さない
    button.addEventListener('click', (e) => { if (e.detail === 0) go(); else button.blur(); }); // キーで押した
    return button;
  }

  // 記録する。記録したあとなら、次の手順か、ノートへ進む
  private press(): void {
    const { lab, i, step } = this;
    if (!lab || !step) return;
    if (i < 0) return this.note();
    if (this.done) {
      const after = this.next(lab, i);
      if (after >= 0) return this.enter(lab, lab.steps[after], after, after === i + 1 && !!lab.steps[after].keep);
      this.stop();
      return this.host.note(lab.id);
    }
    this.read = this.look(this.host.probe()); // 読み直してから記録する
    const { values } = this.read;
    if (!values) return this.dress();
    this.book.record(lab, i, values);
    this.done = true;
    this.read = { now: `記録しました: ${step.write!(values)}` };
    this.dress();
    this.onChange(true);
  }

  // いまの様子から、この手順の値を読む
  private look(probe: Probe): Read {
    const step = this.step!;
    if (this.scene(step).link) {
      if (probe.tab) return { now: '─', why: '太陽系の地図を閉じると、続きを測れます' };
      if (!probe.ready) return { now: '移動しています…' };
    }
    return step.read(probe, this.marks);
  }

  // 毎フレーム呼ぶ
  update(dt: number): void {
    const { step, host } = this;
    if (!step) return;
    if (this.to !== null) {
      host.shift(this.to);
      this.to = null;
      this.wait = 0;
    }
    this.wait -= dt;
    if (this.wait > 0 || this.done) return;
    this.wait = READ;
    const probe = host.probe();
    if (this.due && probe.ready && !probe.tab) {
      this.due = false;
      return host.rule(step.rule!(this.marks));
    }
    this.read = this.look(probe);
    this.dress();
  }

  // 読みと、押せるボタンを書く
  private dress(): void {
    const { root, read: { now, why = '', values, needle }, done, i, lab } = this;
    const key = `${done}|${now}|${why}|${Boolean(values)}|${needle?.toFixed(0)}`;
    if (key === this.shown || !lab) return;
    this.shown = key;
    this.now.replaceChildren(...spoken(now));
    this.why.replaceChildren(...spoken(why));
    this.needle.style.display = needle === undefined ? 'none' : '';
    if (needle !== undefined) this.needle.style.transform = `rotate(${needle.toFixed(0)}deg)`;
    const after = done ? this.next(lab, i) : -1;
    root.classList.toggle('done', done);
    root.classList.toggle('fit', Boolean(values));
    this.main.textContent = i < 0 ? 'ノートへ戻る' : !done ? '記録する' : after >= 0 ? `次へ: ${lab.steps[after].name}` : '計算と答え合わせへ';
    this.main.disabled = i >= 0 && !done && !values;
    this.redo.hidden = !done;
    this.line.hidden = done || !this.step!.rule;
  }
}
