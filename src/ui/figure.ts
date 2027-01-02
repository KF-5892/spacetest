import type { PlanetKind } from '../sky/bodies';

// 図と表を組み立てるときの、小さな道具

const SVG = 'http://www.w3.org/2000/svg';

export function make<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', name = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (name) node.className = name;
  return node;
}

// 図や一覧での、惑星と月の色
export const COLORS: Record<PlanetKind | 'moon', string> = {
  mercury: '#b9b1a7', venus: '#f0dca4', earth: '#7fc4ff', moon: '#cfd3da', mars: '#f08a5c', jupiter: '#e2c39a', saturn: '#efd98f', uranus: '#9fe3e0', neptune: '#7da2ff',
};

// 出典へのリンクを、「、」でつなぐ
export const linked = (sources: readonly (readonly [name: string, url: string])[]): (string | HTMLElement)[] => sources.flatMap(([name, url], i) => {
  const link = Object.assign(make('a', name), { href: url, target: '_blank', rel: 'noopener' });
  return i ? ['、', link] : [link];
});
// 文字のおよその幅(px)。かなや漢字は、大きさと同じ
export const wideOf = (words: string, size: number): number => [...words].reduce((sum, c) => sum + (c.charCodeAt(0) > 0x2000 ? size : 0.58 * size), 0);

export function draw(tag: string, set: Record<string, string | number>, into: Element): SVGElement {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(set)) node.setAttribute(key, String(value));
  into.append(node);
  return node;
}

interface Label {
  text: SVGElement;
  wide: number;
  r: number;  // 丸の半径
  x: number;
  y: number;
  side: number;
}
const SIDES: readonly ((r: number) => { x: number; y: number; anchor: string })[] = [
  (r) => ({ x: 0, y: -r - 5, anchor: 'middle' }), (r) => ({ x: r + 5, y: 4, anchor: 'start' }),
  (r) => ({ x: 0, y: r + 14, anchor: 'middle' }), (r) => ({ x: -r - 5, y: 4, anchor: 'end' }),
  (r) => ({ x: r + 2, y: -r, anchor: 'start' }), (r) => ({ x: r + 2, y: r + 10, anchor: 'start' }),
  (r) => ({ x: -r - 2, y: r + 10, anchor: 'end' }), (r) => ({ x: -r - 2, y: -r, anchor: 'end' }),
];
const SLIDE = 4; // 左右に置いた名前を、丸のほうへ寄せてよい幅
type Box = readonly [left: number, top: number, right: number, bottom: number];
const shared = (a: Box, b: Box) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

// 図の中の名前。丸の上・右・下・左のうち、重なりの少ない側に置く
export class Labels<K> {
  private readonly all = new Map<K, Label>();
  private readonly fixed: { text: SVGElement; at: Box; keep: boolean }[] = [];

  clear(): void {
    this.all.clear();
    this.fixed.length = 0;
  }

  // 名前がよける、目盛りの文字。描いた文字の位置を測る。keep でなければ、名前か丸が重なった文字は、消す
  avoid(texts: Iterable<SVGElement>, keep = false): void {
    this.fixed.length = 0;
    for (const text of texts) {
      const { x, y, width, height } = (text as SVGGraphicsElement).getBBox();
      this.fixed.push({ text, at: [x, y, x + width, y + height], keep });
    }
  }

  // r は、名前を付ける丸の半径
  add(key: K, words: string, r: number, into: Element, name = ''): void {
    const text = draw('text', name ? { class: name } : {}, into);
    text.textContent = words;
    this.all.set(key, { text, wide: 12 * words.length, r, x: 0, y: 0, side: 0 });
  }

  move(key: K, x: number, y: number): void {
    const label = this.all.get(key);
    if (label) [label.x, label.y] = [x, y];
  }

  // 選んだ印の輪の外へ、名前を離す
  widen(key: K, r: number): void {
    const label = this.all.get(key);
    if (label) label.r = r;
  }

  // ほかの名前や丸に重なりにくい側を選ぶ。1つ動かすとほかの空きも変わるので、何度か見直す。half は図の横幅の半分。
  // 動く図では、ちらつかないよう、今の側を優先する。上下にも端がある、動かない図では、高さの半分を tall に渡す。
  // このときは、斜めの位置も使い、始めの側を変えて何通りか試して、いちばん良いものを選ぶ
  arrange(half: number, tall = Infinity): void {
    const labels = [...this.all.values()];
    const still = tall < Infinity;
    const [sides, edge, hold] = still ? [SIDES, 120, 0] : [SIDES.slice(0, 4), 20, 25];
    const dots = labels.map(({ x, y, r }): Box => [x - r - 2, y - r - 2, x + r + 2, y + r + 2]);
    const box = (label: Label, side: number): Box => {
      const { x, y, anchor } = SIDES[side](label.r);
      let [left, top] = [label.x + x - label.wide * (anchor === 'middle' ? 0.5 : anchor === 'end' ? 1 : 0), label.y + y - 11];
      // 図の端では、内側へずらす
      if (anchor === 'middle') left = Math.max(3 - half, Math.min(half - 3 - label.wide, left));
      else {
        left = anchor === 'start' ? Math.max(left - SLIDE, Math.min(half - 3 - label.wide, left)) : Math.min(left + SLIDE, Math.max(3 - half, left));
        top = Math.max(2 - tall, Math.min(tall - 16, top));
      }
      return [left, top, left + label.wide, top + 14];
    };
    const settle = (spots: number[]) => {
      const names = labels.map((label, i) => box(label, spots[i]));
      let total = 0;
      for (let round = 0; round < 3; round++) {
        total = 0;
        for (const [i, label] of labels.entries()) {
          const cost = sides.map((_, side) => {
            const at = box(label, side);
            const outside = Math.max(0, -half - at[0], at[2] - half) + Math.max(0, -tall - at[1], at[3] - tall);
            const covered = names.reduce((sum, other, n) => sum + (n === i ? 0 : shared(at, other)), 0) + this.fixed.reduce((sum, other) => sum + 0.4 * shared(at, other.at), 0);
            return covered + dots.reduce((sum, dot, n) => sum + (n === i ? 0 : 1.5 * shared(at, dot)), 0) + edge * outside + 3 * side - (side === spots[i] ? hold : 0);
          });
          const least = Math.min(...cost);
          spots[i] = cost.indexOf(least);
          names[i] = box(label, spots[i]);
          total += least;
        }
      }
      return { spots, names, total };
    };
    const tries = still ? sides.map((_, side) => settle(labels.map(() => side))) : [settle(labels.map(({ side }) => side))];
    const { spots, names } = tries.reduce((best, one) => (one.total < best.total ? one : best));
    for (const [i, label] of labels.entries()) label.side = spots[i];
    for (const { text, at, keep } of this.fixed) if (!keep && [...names, ...dots].some((one) => shared(one, at) > 10)) text.remove();
    for (const [i, label] of labels.entries()) {
      const { anchor } = SIDES[label.side](label.r);
      label.text.setAttribute('x', String(names[i][0] + label.wide * (anchor === 'middle' ? 0.5 : anchor === 'end' ? 1 : 0) - label.x));
      label.text.setAttribute('y', String(names[i][1] + 11 - label.y));
      label.text.style.textAnchor = anchor;
    }
  }
}
