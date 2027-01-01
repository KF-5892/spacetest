// 図と表を組み立てるときの、小さな道具

const SVG = 'http://www.w3.org/2000/svg';

export function make<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', name = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (name) node.className = name;
  return node;
}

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
];
type Box = readonly [left: number, top: number, right: number, bottom: number];
const shared = (a: Box, b: Box) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

// 図の中の名前。丸の上・右・下・左のうち、重なりの少ない側に置く
export class Labels<K> {
  private readonly all = new Map<K, Label>();
  private readonly fixed: Box[] = [];

  clear(): void {
    this.all.clear();
    this.fixed.length = 0;
  }

  // 名前がよける、動かない文字。描いた文字の位置を測る
  avoid(texts: Iterable<SVGElement>): void {
    this.fixed.length = 0;
    for (const text of texts) {
      const { x, y, width, height } = (text as SVGGraphicsElement).getBBox();
      this.fixed.push([x, y, x + width, y + height]);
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

  // ほかの名前や丸に重なりにくい側を選ぶ。1つ動かすとほかの空きも変わるので、何度か見直す。
  // 動いている間にちらつかないよう、今の側を優先する。half は図の半分の大きさ
  arrange(half: number): void {
    const labels = [...this.all.values()];
    const dots = labels.map(({ x, y, r }): Box => [x - r - 2, y - r - 2, x + r + 2, y + r + 2]);
    const box = (label: Label, side: number): Box => {
      const { x, y, anchor } = SIDES[side](label.r);
      const left = label.x + x - label.wide * (anchor === 'middle' ? 0.5 : anchor === 'end' ? 1 : 0);
      return [left, label.y + y - 11, left + label.wide, label.y + y + 3];
    };
    const names = labels.map((label) => box(label, label.side));
    for (let round = 0; round < 3; round++) for (const [i, label] of labels.entries()) {
      const cost = SIDES.map((_, side) => {
        const at = box(label, side);
        const outside = Math.max(0, -half - at[0], at[2] - half);
        const covered = [...names.filter((_, n) => n !== i), ...this.fixed].reduce((sum, other) => sum + shared(at, other), 0);
        return covered + dots.reduce((sum, dot, n) => sum + (n === i ? 0 : 1.5 * shared(at, dot)), 0) + 20 * outside + 3 * side - (side === label.side ? 25 : 0);
      });
      label.side = cost.indexOf(Math.min(...cost));
      names[i] = box(label, label.side);
    }
    for (const label of labels) {
      const { x, y, anchor } = SIDES[label.side](label.r);
      label.text.setAttribute('x', String(x));
      label.text.setAttribute('y', String(y));
      label.text.style.textAnchor = anchor;
    }
  }
}
