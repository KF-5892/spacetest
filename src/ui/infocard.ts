// 今いる場所の解説カード(FR-22)

import { CARDS } from '../cards';
import type { Card } from '../cards';

// 空白は数字と単位の間にしかない。そこで行が変わらないようにする
const joined = (words: string) => words.replaceAll(' ', '\u00a0');

export class InfoCard {
  private readonly panel = document.getElementById('card')!;
  private readonly button = document.getElementById('card-btn') as HTMLButtonElement;
  private place: string | null = null;
  private card: Card | undefined;
  // 開くか閉じるかは、次の場所へ行っても引き継ぐ。スマホでは景色が隠れるので、ボタンを押すまで開かない
  private wanted = window.matchMedia('(min-width: 641px) and (min-height: 481px)').matches;

  constructor() {
    for (const button of [this.button, document.getElementById('card-close') as HTMLButtonElement]) {
      button.addEventListener('click', () => { button.blur(); this.toggle(); });
    }
  }

  // 今いる場所を伝える。近くに何もなければ null。新しい場所に来たときだけ true を返す
  show(place: string | null): boolean {
    if (place === this.place) return false;
    this.place = place;
    this.card = place === null ? undefined : CARDS[place];
    if (place !== null && this.card) this.fill(place, this.card);
    this.refresh();
    return this.card !== undefined;
  }

  toggle(): void {
    if (!this.card) return;
    this.wanted = !this.wanted;
    this.refresh();
  }

  private refresh(): void {
    this.button.classList.toggle('hidden', !this.card);
    this.button.setAttribute('aria-expanded', String(this.wanted));
    document.body.classList.toggle('card-open', this.card !== undefined && this.wanted);
  }

  private fill(place: string, card: Card): void {
    const [title, figures, text, note, sources] = this.panel.querySelectorAll<HTMLElement>('h2, dl, .card-text, .card-note, .card-sources');
    title.textContent = place;
    figures.replaceChildren(...card.figures.map((pair) => {
      const row = document.createElement('div');
      row.append(...pair.map((words, i) => {
        const cell = document.createElement(i === 0 ? 'dt' : 'dd');
        cell.textContent = joined(words);
        return cell;
      }));
      return row;
    }));
    text.textContent = joined(card.text);
    note.textContent = joined(card.note ?? '');
    sources.replaceChildren('出典: ', ...card.sources.flatMap(([name, url], i) => {
      const link = document.createElement('a');
      Object.assign(link, { textContent: name, href: url, target: '_blank', rel: 'noopener' });
      return i === 0 ? [link] : ['、', link];
    }));
    this.panel.scrollTop = 0;
  }
}
