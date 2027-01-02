import { LABS, Notebook } from '../labs';
import type { Check, Lab, Values } from '../labs';
import { BODIES } from '../sky/bodies';
import { toCsv } from '../sky/csv';
import { COLORS, linked, make } from './figure';
import { graphOf, sketchOf } from './labfigures';
import { saveCsv } from './save';
import { Task, spoken } from './task';
import type { Host } from './task';
import { number } from './words';
import './labs.css';

// ============================================================
// 太陽系の地図の「実習」(FR-84)。問いの一覧と、題ごとのノート
//  - ノートは、問い・予想・考え方・記録・計算・答え合わせ・分かること・測った値のもと、の順。測り終えるまで、答えは伏せておく
//  - 測る帯(ui/task.ts)も、ここで作って動かす
// ============================================================

// 求めた値の、公表値からのずれ(割合)。公表値に幅があれば、近いほうの端から測る
function offOf({ mine, book }: Check): number {
  const [low, high] = typeof book === 'number' ? [book, book] : book;
  return mine < low ? mine / low - 1 : mine > high ? mine / high - 1 : 0;
}
function verdict(check: Check): string {
  const off = offOf(check);
  const size = off === 0 && typeof check.book !== 'number' ? '範囲の中' : `${off > 0 ? '+' : ''}${number(100 * off, 1)}%`;
  return `${Math.abs(off) <= check.fair ? '○' : '△'} ${size}`;
}

export class LabChart {
  private readonly book = new Notebook();
  private readonly task: Task;
  private readonly root = document.querySelector<HTMLElement>('.chart-lab')!;
  private readonly list = make('div', '', 'lab-list');
  private readonly sheet = make('div', '', 'lab-sheet');
  private lab: Lab = LABS[0];
  private peeked: Lab | null = null; // 見本の測定値で、答えを見ている題
  private stale = true;              // 書き直さなければならないか
  private fresh = false;             // ノートを離れている間に、記録したか

  constructor(host: Host) {
    this.task = new Task(host, this.book, (recorded) => {
      this.stale = true;
      if (recorded) this.fresh = true;
    });
    this.list.setAttribute('role', 'group');
    this.list.setAttribute('aria-label', '実習の一覧');
    const body = make('div', '', 'lab-body');
    body.append(this.list, this.sheet);
    this.root.append(make('p', '惑星ごとの問いに、自分で測った値で答えます。予想して、測って、計算して、公表されている値と比べましょう。', 'chart-text lab-intro'), body);
  }

  // key は、題の名前か天体。null なら、前に見ていた題
  show(key: string | null): void {
    const lab = LABS.find(({ id, kind }) => id === key || kind === key);
    if (lab) this.pick(lab);
    else if (this.stale) this.draw(); // 書きこみの途中で画面の大きさが変わっても、作り直さない
    if (this.fresh && lab && this.book.full(lab)) this.sheet.querySelector('.lab-sums')?.scrollIntoView({ block: 'start' });
    this.fresh = false;
  }

  place(charting: boolean): void {
    this.task.place(charting);
  }

  update(dt: number): void {
    this.task.update(dt);
  }

  quit(): void {
    this.task.stop();
  }

  private pick(lab: Lab): void {
    this.lab = lab;
    this.root.classList.add('reading'); // 狭い画面では、一覧をノートに替える
    this.draw();
    this.root.closest('.panel')!.scrollTop = 0;
  }

  private draw(): void {
    this.stale = false;
    this.list.replaceChildren(...LABS.map((lab) => {
      const { marks } = this.book.of(lab);
      const count = marks.filter((values) => values !== null).length;
      const button = this.button('', () => this.pick(lab));
      button.setAttribute('aria-pressed', String(lab === this.lab));
      button.style.setProperty('--dot', COLORS[lab.kind]);
      const words = make('span');
      words.append(make('small', `${BODIES[lab.kind].name} ┆ ${lab.tool}`), lab.title);
      button.append(words, make('em', count === marks.length ? '済' : count ? `${count}/${marks.length}` : ''));
      return button;
    }), this.counting());
    this.write();
  }

  // クレーターを数える画面(FR-87)への入口
  private counting(): HTMLAnchorElement {
    const link = Object.assign(make('a'), { href: '#count=' });
    const words = make('span');
    words.append(make('small', '月・水星・火星 ┆ 探査機の写真'), 'クレーターを数えて、土地の年齢を求める');
    link.append(words);
    return link;
  }

  private button(words: string, run: () => void, name = ''): HTMLButtonElement {
    const button = make('button', words, name);
    button.addEventListener('click', run);
    return button;
  }

  // ノートを書く
  private write(): void {
    const { lab, book, task, sheet } = this;
    const note = book.of(lab);
    const full = book.full(lab);
    const marks = full ?? (this.peeked === lab ? lab.sample : null);
    const started = note.marks.some((values) => values !== null);

    const head = make('h3', '', 'lab-title');
    head.append(make('small', BODIES[lab.kind].name), lab.title);
    sheet.replaceChildren(
      this.button('← 一覧へ', () => { this.root.classList.remove('reading'); }, 'plain lab-back'),
      head, make('p', lab.back, 'chart-text'),
      this.guess(lab, marks !== null),
      make('h3', '考え方'), this.idea(lab),
      make('h3', `測る(${lab.tool})`), this.records(lab),
      ...(task.running === lab ? [this.button('測定へ戻る', () => task.resume(), 'go')]
        : full ? [] : [this.button(started ? '続きから測る' : '測り始める', () => task.begin(lab), 'go')]),
      ...(marks ? this.results(lab, marks, full !== null) : this.sealed(lab)),
      make('h3', 'さらに調べる'), this.more(lab),
      make('h3', '気づいたこと'), this.memo(lab),
      this.sources(lab), this.tools(lab, started),
      make('p', '記録と書きこみは、このブラウザの中にだけ残ります。どこにも送りません。', 'chart-foot'),
    );
  }

  private guess(lab: Lab, open: boolean): HTMLElement {
    const { ask, choices, right } = lab.guess;
    const { guess } = this.book.of(lab);
    const box = make('div', '', 'lab-guess');
    const row = make('div', '', 'lab-choices');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', '予想');
    row.append(...choices.map((choice, i) => {
      const button = this.button(open && i === right ? `○ ${choice}` : choice, () => { this.book.change(lab, { guess: i }); this.write(); }, open && i === right ? 'right' : '');
      button.setAttribute('aria-pressed', String(i === guess));
      button.disabled = open;
      return button;
    }));
    box.append(make('p', `予想: ${ask}`), row);
    if (open && guess !== null) box.append(make('p', guess === right ? '予想のとおりでした。' : `予想は「${choices[guess]}」でした。答えは「${choices[right]}」です。`, 'lab-reply'));
    return box;
  }

  private idea(lab: Lab): HTMLElement {
    const box = make('div', '', 'lab-idea');
    box.append(make('p', lab.idea, 'chart-text'), sketchOf(lab.id));
    return box;
  }

  private records(lab: Lab): HTMLElement {
    const table = make('table', '', 'lab-records');
    const { marks } = this.book.of(lab);
    table.append(...lab.steps.map((step, i) => {
      const row = make('tr');
      const values = marks[i];
      const cell = make('td', values ? step.write!(values) : '─');
      const act = make('td');
      if (values) act.append(this.button('測り直す', () => this.task.begin(lab, i), 'plain'));
      row.append(make('th', `${i + 1}. ${step.name}`), cell, act);
      return row;
    }));
    return table;
  }

  // 測り終えるまでは、答えを伏せておく
  private sealed(lab: Lab): HTMLElement[] {
    const box = make('div', '', 'lab-sealed');
    box.append(make('p', '手順を全部測ると、ここに計算と答え合わせが出ます。', 'chart-text'), this.button('測らずに、見本の値で答えを見る', () => { this.peeked = lab; this.write(); }, 'plain'));
    return [make('h3', '計算と答え合わせ'), box];
  }

  private results(lab: Lab, marks: readonly Values[], mine: boolean): HTMLElement[] {
    const { lines, checks } = lab.solve(marks);
    const sums = make('dl', '', 'lab-lines');
    for (const [what, how] of lines) {
      const line = make('div');
      line.append(make('dt', what), make('dd', how));
      sums.append(line);
    }
    const table = make('table', '', 'lab-checks');
    const top = make('tr');
    top.append(...['', '求めた値', '比べる値', '差'].map((words) => make('th', words)));
    const head = make('thead');
    head.append(top);
    const body = make('tbody');
    for (const check of checks) {
      const row = make('tr');
      const known = make('td', check.known);
      known.append(make('small', check.from));
      row.append(make('th', check.name), make('td', check.text), known, make('td', verdict(check)));
      body.append(row);
    }
    table.append(head, body);
    const wide = checks.filter((check) => Math.abs(offOf(check)) > check.fair);
    const words = [
      ...wide.map(({ say }) => say).filter((say) => say !== undefined),
      ...(wide.some(({ say }) => say === undefined) ? ['△は、ずれが大きめです。「ずれの主な原因」を読み、記録を見直しましょう。'] : []),
      ...(wide.length ? [] : ['どれも、測り方の粗さの範囲で、合っています。']),
    ];
    const graph = graphOf(lab.id, marks);
    return [
      make('h3', mine ? '計算' : '計算(見本の測定値。測ると、自分の値に変わります)', 'lab-sums'), sums,
      make('h3', '答え合わせ'), table, ...words.map((text) => make('p', text, 'chart-text')), ...(graph ? [graph] : []),
      make('h3', '分かること'), make('p', lab.found, 'chart-text'),
      make('h3', 'ずれの主な原因'), make('p', lab.rough, 'chart-text'),
      make('h3', '測った値のもと'), make('p', lab.based, 'chart-text'),
    ];
  }

  private more(lab: Lab): HTMLElement {
    const list = make('ul', '', 'lab-more');
    list.append(...lab.more.map((step) => {
      const item = make('li');
      const words = make('p');
      words.append(make('b', step.name), ...spoken(step.say));
      item.append(words, this.button('開く', () => this.task.explore(lab, step), 'plain'));
      return item;
    }));
    return list;
  }

  private memo(lab: Lab): HTMLElement {
    const memo = make('textarea');
    memo.rows = 3;
    memo.maxLength = 2000;
    memo.value = this.book.of(lab).memo;
    memo.setAttribute('aria-label', '気づいたこと');
    memo.placeholder = '気づいたことや、次に調べたいこと';
    memo.addEventListener('input', () => this.book.change(lab, { memo: memo.value }));
    memo.addEventListener('keydown', (e) => e.stopPropagation()); // 書いている文字を、キーの操作とみなさない
    return memo;
  }

  private sources(lab: Lab): HTMLElement {
    const box = make('p', '出典: ', 'chart-sources');
    box.append(...linked(lab.sources));
    return box;
  }

  private tools(lab: Lab, started: boolean): HTMLElement {
    const box = make('div', '', 'lab-tools');
    const share = this.button('この実習のリンクをコピー', () => {
      const link = `${location.href.replace(/#.*$/, '')}#lab=${lab.id}`;
      const ask = () => window.prompt('この実習を開くリンク', link);
      if (navigator.clipboard) navigator.clipboard.writeText(link).then(() => { share.textContent = 'コピーしました'; }, ask);
      else ask();
    }, 'plain');
    let sure = false;
    const erase = this.button('この実習の記録を消す', () => {
      if (!sure) {
        sure = true;
        erase.textContent = 'もう一度押すと、消えます';
        return;
      }
      if (this.task.running === lab) this.task.stop();
      this.peeked = null;
      this.book.change(lab, { guess: null, marks: lab.steps.map(() => null), memo: '' });
      this.draw();
    }, 'plain');
    const { guess, memo } = this.book.of(lab);
    box.append(this.button('ノートを保存 (CSV)', () => saveCsv(`cosmoliner-lab-${lab.id}.csv`, this.csv(lab)), 'plain'), share, ...(started || memo || guess !== null ? [erase] : []));
    return box;
  }

  private csv(lab: Lab): string {
    const { guess, marks, memo } = this.book.of(lab);
    const full = this.book.full(lab);
    const { lines, checks } = full ? lab.solve(full) : { lines: [], checks: [] };
    return toCsv([
      ['実習', lab.title], ['天体', BODIES[lab.kind].name], ['測り方', lab.tool], [lab.guess.ask, guess === null ? '' : `予想: ${lab.guess.choices[guess]}`], [],
      ['手順', '記録'], ...lab.steps.map((step, i) => [step.name, marks[i] ? step.write!(marks[i]!) : '']), [],
      ...(full ? [['計算', '式と答え'], ...lines.map((line) => [...line]), [], ['答え合わせ', '求めた値', '比べる値', '差', '出どころ'], ...checks.map((check) => [check.name, check.text, check.known, verdict(check), check.from]), []] : []),
      ['測った値のもと', lab.based], ['気づいたこと', memo], [], ...lab.sources.map(([name, url]) => ['出典', name, url]),
    ]);
  }
}
