// 今いる場所の解説(FR-22)と、大気の解説(FR-34)のカード

import { GASES } from '../atmosphere';
import type { Outside, Zone } from '../atmosphere';
import { AIR_CARDS, CARDS, LATE_CARDS } from '../cards';
import type { Card } from '../cards';
import { craftCard } from '../craftcards';
import { fieldCard } from '../fieldcards';
import { insideCard } from '../insidecards';
import { rockCard } from '../rockcards';
import { BODIES, PLANETS } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import { seasonCard } from '../sky/daylight';
import { STUFF, WITHIN, interiorOf } from '../sky/interiors';
import { isMagnet } from '../sky/magnetism';
import type { Opening } from './chart';
import { linked, make } from './figure';
import { gasBar, gasName } from './gauges';
import { ProfileChart } from './profile';
import { number } from './words';

// 空白は数字と単位の間にしかない。そこで行が変わらないようにする
const joined = (words: string) => words.replaceAll(' ', '\u00a0');

// 内部の層の一覧。浅い層から並べ、表面からの深さを添える
function layerList(kind: NonNullable<Card['layers']>): HTMLElement[] {
  const { radius, shells } = interiorOf(kind);
  return shells.map(({ name, what, stuff, top }, i) => {
    const row = make('div');
    const chip = make('i');
    chip.style.background = STUFF[stuff].color;
    row.append(chip, make('b', name), make('span', joined(`${number(radius - top)}〜${number(radius - (i ? shells[i - 1].top : 0))} km`)), make('small', joined(what)));
    return row;
  }).reverse();
}

const LABBED: readonly BodyKind[] = [...PLANETS, 'moon']; // 実習(FR-84)と、見どころ(FR-86)のある天体

export class InfoCard {
  private readonly panel = document.getElementById('card')!;
  private readonly button = document.getElementById('card-btn') as HTMLButtonElement;
  private readonly chart = new ProfileChart(this.panel.querySelector('.card-chart')!);
  private place: string | null = null;
  private zone: Zone = 'space';
  private shown: Card | undefined; // カードに書いてある解説
  // 開くか閉じるかは、次の場所へ行っても引き継ぐ。スマホでは景色が隠れるので、ボタンを押すまで開かない
  private wanted = window.matchMedia('(min-width: 641px) and (min-height: 481px)').matches;
  private airing = false; // 大気の解説を開いているか。開いている間は、場所の解説に代えて出す
  private readonly more = document.getElementById('card-more') as HTMLButtonElement; // 太陽系の地図の、内部・磁場・探査・地質・季節の図へ進むボタン
  private readonly land = document.getElementById('card-land') as HTMLButtonElement; // 探査機が降りた所の、地形へ降りるボタン
  private readonly lab = document.getElementById('card-lab') as HTMLButtonElement; // その天体の実習へ進むボタン
  private readonly trail = document.getElementById('card-trail') as HTMLButtonElement; // その天体の見どころをめぐるボタン
  private readonly seen = document.getElementById('card-seen') as HTMLButtonElement; // 地球から見た姿(FR-88)へ進むボタン
  private about: BodyKind | undefined;
  private studied: BodyKind | undefined;

  // onMore は、ボタンで先へ進むときに呼ぶ。graph が null でなければ、太陽系の地図の、その図を、null なら、切り開いた姿を見せる。onLand は、その地表へ降りるとき、onLab は、その天体の実習へ進むとき、onTrail は、その天体の見どころをめぐるとき、onSeen は、地球から見た姿を調べるとき
  constructor(onMore: (kind: BodyKind, graph: Opening) => void, onLand: (id: string) => void, onLab: (kind: BodyKind) => void, onTrail: (kind: BodyKind) => void, onSeen: (kind: BodyKind) => void) {
    this.more.addEventListener('click', () => {
      this.more.blur();
      const { layers, field, craft, rock, season } = this.shown!;
      onMore(this.about!, layers ? 'inside' : field ? 'field' : craft ? 'craft' : rock ? 'rock' : season ? 'season' : null);
    });
    this.land.addEventListener('click', () => { this.land.blur(); onLand(this.shown!.ground!); });
    this.lab.addEventListener('click', () => { this.lab.blur(); onLab(this.studied!); });
    this.trail.addEventListener('click', () => { this.trail.blur(); onTrail(this.studied!); });
    this.seen.addEventListener('click', () => { this.seen.blur(); onSeen(this.studied!); });
    this.button.addEventListener('click', () => { this.button.blur(); this.toggle(); });
    document.getElementById('card-close')!.addEventListener('click', () => {
      if (this.airing) this.airing = false;
      else this.wanted = false;
      this.refresh();
    });
  }

  // 今いる場所を伝える。近くに何もなければ null。新しい場所に来たときだけ true を返す
  show(place: string | null): boolean {
    if (place === this.place) return false;
    this.place = place;
    this.refresh();
    return this.card !== undefined;
  }

  // 機体の外の様子を伝える。height は高さ(km)で、水の中では深さ(m)
  feel({ zone, celsius }: Outside, height: number): void {
    if (zone !== this.zone) {
      this.zone = zone;
      this.refresh();
    }
    if (this.airing) this.chart.mark(height, celsius);
  }

  // 場所の解説を開け閉めする
  toggle(): void {
    if (!this.card) return;
    this.wanted = this.airing || !this.wanted;
    this.airing = false;
    this.refresh();
  }

  close(): void {
    this.wanted = this.airing = false;
    this.refresh();
  }

  // 大気の解説を開け閉めする
  toggleAir(open = !this.airing): void {
    this.airing = open;
    this.refresh();
  }

  private get card(): Card | undefined {
    return this.place === null ? undefined : LATE_CARDS[this.place] ?? CARDS[this.place] ?? insideCard(this.place) ?? fieldCard(this.place) ?? craftCard(this.place) ?? rockCard(this.place) ?? seasonCard(this.place);
  }

  private refresh(): void {
    const { card, airing } = this;
    const open = airing ? AIR_CARDS[this.zone] : this.wanted ? card : undefined;
    this.button.classList.toggle('hidden', !card);
    this.button.setAttribute('aria-expanded', String(open !== undefined && !airing));
    document.body.classList.toggle('card-open', open !== undefined);
    if (!open || open === this.shown) return;
    this.shown = open;
    this.fill(open.title ?? this.place!, open, airing ? GASES[this.zone] : undefined);
  }

  private fill(name: string, card: Card, gases: (typeof GASES)[Zone]): void {
    const [title, air, layers, figures, text, note, sources] =
      this.panel.querySelectorAll<HTMLElement>('h2, .card-gases, .card-layers, dl, .card-text, .card-note, .card-sources');
    title.textContent = name;
    air.replaceChildren(...(gases ? [gasBar(gases), ...gases.map((gas) => gasName(gas))] : []));
    layers.replaceChildren(...(card.layers ? [make('small', '表面からの深さ'), ...layerList(card.layers)] : []));
    figures.replaceChildren(...card.figures.map((pair) => {
      const row = document.createElement('div');
      row.append(...pair.map((words, i) => {
        const cell = document.createElement(i === 0 ? 'dt' : 'dd');
        cell.textContent = joined(words);
        return cell;
      }));
      return row;
    }));
    this.about = card.layers ?? card.field ?? card.craft ?? card.rock ?? card.season ?? WITHIN.find((kind) => BODIES[kind].name === name);
    this.more.textContent = card.layers ? 'グラフを見る・ほかの天体と比べる' : card.field ? `${isMagnet(card.field) ? '地図を見る・' : ''}ほかの天体と比べる` : card.craft ? '年表と、ほかの探査機を見る' : card.rock ? '土地の一覧を見る・ほかの天体と比べる' : card.season ? '1年の図を見る・ほかの天体と比べる' : '切り開いて、内部を見る';
    this.land.classList.toggle('hidden', !card.ground);
    this.more.classList.toggle('hidden', !this.about);
    this.studied = LABBED.find((kind) => BODIES[kind].name === name);
    this.lab.classList.toggle('hidden', !this.studied);
    this.trail.classList.toggle('hidden', !this.studied);
    this.seen.classList.toggle('hidden', !this.studied || this.studied === 'earth');
    this.chart.draw(card.chart);
    text.textContent = joined(card.text);
    note.textContent = joined(card.note ?? '');
    sources.replaceChildren('出典: ', ...linked(card.sources));
    this.panel.scrollTop = 0;
  }
}
