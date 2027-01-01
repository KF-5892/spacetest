import * as THREE from 'three';
import type { Place } from '../sky/names';
import type { Charted } from '../world/charted';
import { font } from './section';
import type { SkyName } from './skyguide';

// 景色に重ねる名前。惑星や地表の地名(FR-72)は、見えている側の、画面でほどよい大きさに見える地形を選ぶ。
// 星空の名前(FR-77)は、その残りの所に置く。どちらも、ほかの表示と重ならないようにする

const REFRESH = 0.25; // 選び直す間隔(秒)
const LEAST = 26;     // これより小さく見える地形の名前は出さない(px)
const ROW = 24;       // 名前どうしの、上下の間隔(px)。星の名前は星の下か上に、星座の名前は、決まった所かその上下に置く
// 名前が重ならないようにする表示
const PANELS = '#toolbar button, #sound summary, .fi-target, #landings, #map, #map-tools, #readout, #ruler, #ruler-layer g, .fi-actions button, .fi-keys, .fi-touch, #stick, #thrusters button, #card, #console, .marker';
const CHIP = 5; // 内部の層の名前に添える、色の印の幅(px)
const SEEN: CheckVisibilityOptions = { opacityProperty: true, visibilityProperty: true };

type Look = 'place' | 'famous' | 'shell' | 'craft' | SkyName['look'];
// 文字の大きさ・太さ・色。画面でも、保存する画像でも同じ
const LOOKS: Record<Look, readonly [size: number, weight: number, color: string]> = {
  place: [11, 400, '#e9f3ff'], famous: [12, 700, '#fff3d6'], shell: [12, 700, '#f4f8ff'], craft: [11, 700, '#f4f8ff'],
  planet: [12, 700, '#ffe2a8'], lit: [14, 700, '#bfe0ff'], figure: [12, 400, '#86abd6'], star: [11, 400, '#dfeaff'], letter: [11, 400, '#9db9dc'], circle: [11, 400, '#e6c98c'],
};

interface Label {
  title: string;
  look: Look;
  drop: number; // 指す所から下へずらす幅(px)
  aside?: boolean; // 必ず drop だけずらすか
  color?: string; // 内部の層の色。暗い地の上に、印として添える
  find(out: THREE.Vector3): void; // 景色の中での位置
}

// 星空の名前と、ある向きが手前の物に隠れているか
export interface SkyNames {
  names: readonly SkyName[];
  hides(way: THREE.Vector3): boolean;
}

export class PlaceLabels {
  private readonly layer = document.getElementById('place-layer')!;
  private readonly pool: HTMLElement[] = [];
  private places: readonly Place[] = [];
  private shown: Label[] = [];
  private spots: (readonly [label: Label, x: number, y: number])[] = []; // 画面での位置
  private chart: Charted | null = null;
  private wait = 0;
  private readonly at = new THREE.Vector3();

  // どの惑星の地名を出すか。出さないときは null
  use(chart: Charted | null, places: readonly Place[]): void {
    this.chart = chart;
    this.wait = 0;
    this.places = places;
    this.shown = [];
  }

  // names は、地名を出すか。parts は、切り口の層や磁場の軸の名前を、craft は、探査機の名前を出すか。sky は、星空の名前を返す。出さないときは null
  update(dt: number, camera: THREE.PerspectiveCamera, view: THREE.Vector2, on: { names: boolean; parts: boolean; craft: boolean }, sky: (() => SkyNames) | null): void {
    const [chart, parts, craft] = [on.names, on.parts, on.craft].map((one) => (one ? this.chart : null));
    if (!chart && !parts && !craft && !sky) {
      if (this.spots.length) this.draw(this.shown = [], camera, view);
      return;
    }
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = REFRESH;
      this.shown = this.pick(chart, parts, craft, sky?.() ?? null, camera, view);
    }
    this.draw(this.shown, camera, view);
  }

  private project(camera: THREE.PerspectiveCamera, view: THREE.Vector2): [x: number, y: number, z: number] {
    const p = this.at.project(camera);
    return [(p.x * 0.5 + 0.5) * view.x, (-p.y * 0.5 + 0.5) * view.y, p.z];
  }

  private pick(chart: Charted | null, cut: Charted | null, crafts: Charted | null, sky: SkyNames | null, camera: THREE.PerspectiveCamera, view: THREE.Vector2): Label[] {
    const taken: [x: number, y: number, half: number][] = [[view.x / 2, view.y / 2, 14]]; // 照準
    const panels = [...document.querySelectorAll(PANELS)].filter((node) => node.checkVisibility?.(SEEN) ?? true).map((node) => node.getBoundingClientRect()).filter((box) => box.width > 0);
    const out: Label[] = [];
    // 名前を置ける所があれば、置く。手間のかかる、物の陰かどうかは、最後に調べる
    const put = (label: Label, hidden: () => boolean): boolean => {
      label.find(this.at);
      const [x, y, z] = this.project(camera, view);
      const [size] = LOOKS[label.look];
      const half = 0.5 * label.title.length * size * (label.look === 'place' ? 0.67 : 1) + (label.color ? CHIP + 8 : 8);
      if (z > 1 || x < half || x > view.x - half) return false;
      const { look, drop, aside } = label;
      const free = (shift: number) => !taken.some(([a, b, w]) => Math.abs(a - x) < w + half && Math.abs(b - y - shift) < ROW);
      const shift = (look === 'figure' || look === 'lit' ? [0, ROW, -ROW] : look === 'shell' && !aside ? [0, 8, -8, ...(drop ? [drop, -drop] : [])] : [drop, -drop]).find(free);
      if (shift === undefined) return false;
      const row = y + shift;
      if (row < 40 || row > view.y - 90) return false;
      if (panels.some((box) => x + half > box.left && x - half < box.right && row + 10 > box.top && row - 10 < box.bottom)) return false;
      if (hidden()) return false;
      label.drop = shift;
      taken.push([x, row, half]);
      out.push(label);
      return true;
    };
    const big = view.x * view.y > 600000;
    const eye = camera.position;
    const zoom = view.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    for (const { title, color, spots, aside, drop = 0 } of cut?.parts?.(eye) ?? []) spots.some((find) => put({ title, look: 'shell', color, drop, aside, find }, () => false));
    const marked = crafts && new Set([...document.querySelectorAll('.marker')].filter((node) => node.checkVisibility?.(SEEN) ?? true).map((node) => node.querySelector('.marker-label')!.textContent));
    for (const { one, spot } of crafts?.sites ?? []) { // 探査機の名前は、地名より先に置く。地名の分も、少し残す。同じ名前の目印があれば、省く
      if (out.length >= (big ? 13 : 6)) break;
      if (marked!.has(one.name)) continue;
      put({ title: one.name, look: 'craft', drop: 16, find: (at) => { crafts!.find(spot, eye, at); } }, () => false);
    }
    if (chart) {
      const ranked: { place: Place; score: number }[] = [];
      for (const place of this.places) {
        const facing = chart.find(place, eye, this.at);
        if (facing < 0.25) continue; // 裏側と、縁の近く
        const wide = (Math.max(place.reach, chart.unit < 1 ? 0 : 1) / chart.unit / eye.distanceTo(this.at)) * zoom;
        const seen = wide * (place.famous ? 2.6 : 1);
        if (seen < LEAST || wide > view.y * 1.6) continue;
        ranked.push({ place, score: Math.min(seen, 260) * (0.5 + 0.5 * facing) });
      }
      ranked.sort((a, b) => b.score - a.score);
      for (const { place } of ranked) {
        if (out.length >= (big ? 16 : 8)) break;
        const find = (at: THREE.Vector3) => { chart.find(place, eye, at); };
        put({ title: place.title, look: place.famous ? 'famous' : 'place', drop: 0, find }, () => {
          find(this.at);
          return chart.hides?.(this.at, eye) ?? false;
        });
      }
    }
    if (sky) {
      const ahead = camera.getWorldDirection(new THREE.Vector3());
      const most = out.length + (big ? 44 : 18);
      const to = new THREE.Vector3();
      for (const { title, look, way, off } of sky.names) {
        if (out.length >= most) break;
        if (way(to).dot(ahead) < 0.3) continue;
        put({ title, look, drop: off < 0 ? 0 : 13 + off * zoom, find: (at) => { way(at).multiplyScalar(0.5 * camera.far).add(camera.position); } }, () => sky.hides(to));
      }
    }
    return out;
  }

  private draw(labels: readonly Label[], camera: THREE.PerspectiveCamera, view: THREE.Vector2): void {
    while (this.pool.length < labels.length) this.pool.push(this.layer.appendChild(document.createElement('span')));
    this.spots = [];
    this.pool.forEach((node, i) => {
      const label = labels[i];
      node.style.display = label ? '' : 'none';
      if (!label) return;
      label.find(this.at);
      const [x, flat] = this.project(camera, view);
      const y = flat + label.drop;
      this.spots.push([label, x, y]);
      node.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      if (node.textContent !== label.title) node.textContent = label.title;
      node.style.borderLeftColor = label.color ?? '';
      if (node.dataset.look === label.look) return;
      node.dataset.look = label.look;
      const [size, weight, color] = LOOKS[label.look];
      Object.assign(node.style, { fontSize: `${size}px`, fontWeight: String(weight), color });
    });
  }

  // 保存する画像に、同じ名前を描く
  paint(c: CanvasRenderingContext2D): void {
    c.save();
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    c.lineWidth = 3;
    c.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    for (const [{ title, look, color: chip }, x, y] of this.spots) {
      const [size, weight, color] = LOOKS[look];
      c.font = font(size, weight);
      if (chip) { // 画面の表示(style.css)と同じ、暗い地と色の印
        const wide = c.measureText(title).width + 2 * 6 + CHIP;
        c.fillStyle = 'rgba(4, 10, 22, 0.78)';
        c.fillRect(x - wide / 2, y - 10, wide, 20);
        c.fillStyle = chip;
        c.fillRect(x - wide / 2, y - 10, CHIP, 20);
        c.fillStyle = color;
        c.fillText(title, x + CHIP / 2, y);
        continue;
      }
      c.fillStyle = color;
      c.strokeText(title, x, y);
      c.fillText(title, x, y);
    }
    c.restore();
  }
}
