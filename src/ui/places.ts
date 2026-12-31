import * as THREE from 'three';
import type { Place } from '../sky/names';
import type { Charted } from '../world/charted';

// 惑星や地表に重ねる地名(FR-72)。見えている側の、画面でほどよい大きさに見える地形を、重ならないように選ぶ

const REFRESH = 0.25; // 選び直す間隔(秒)
const LEAST = 26;     // これより小さく見える地形の名前は出さない(px)
// 地名が重ならないようにする表示
const PANELS = '#toolbar button, #sound summary, .fi-target, #landings, #map, #map-tools, #readout, .fi-actions button, .fi-keys, .fi-touch, #card, #console, .marker';
const SEEN: CheckVisibilityOptions = { opacityProperty: true, visibilityProperty: true };

export class PlaceLabels {
  private readonly layer = document.getElementById('place-layer')!;
  private readonly pool: HTMLElement[] = [];
  private places: readonly Place[] = [];
  private shown: Place[] = [];
  private chart: Charted | null = null;
  private wait = 0;
  private readonly at = new THREE.Vector3();

  // どの惑星の地名を出すか。出さないときは null
  use(chart: Charted | null, places: readonly Place[]): void {
    this.chart = chart;
    this.wait = 0;
    this.places = places;
  }

  // on が false の間は、すべて隠す
  update(dt: number, camera: THREE.PerspectiveCamera, view: THREE.Vector2, on: boolean): void {
    const { chart } = this;
    if (!chart || !on) {
      if (this.shown.length) this.draw(this.shown = [], camera, view);
      return;
    }
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = REFRESH;
      this.shown = this.pick(chart, camera, view);
    }
    this.draw(this.shown, camera, view);
  }

  private project(camera: THREE.PerspectiveCamera, view: THREE.Vector2): [x: number, y: number, z: number] {
    const p = this.at.project(camera);
    return [(p.x * 0.5 + 0.5) * view.x, (-p.y * 0.5 + 0.5) * view.y, p.z];
  }

  private pick(chart: Charted, camera: THREE.PerspectiveCamera, view: THREE.Vector2): Place[] {
    const eye = camera.position;
    const zoom = view.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const most = view.x * view.y > 600000 ? 16 : 8;
    const ranked: { place: Place; score: number }[] = [];
    for (const place of this.places) {
      const facing = chart.find(place, eye, this.at);
      if (facing < 0.25) continue; // 裏側と、縁の近く
      const wide = (Math.max(place.size, chart.unit < 1 ? 0 : 1) / chart.unit / eye.distanceTo(this.at)) * zoom;
      const seen = wide * (place.famous ? 2.6 : 1);
      if (seen < LEAST || wide > view.y * 1.6) continue;
      ranked.push({ place, score: Math.min(seen, 260) * (0.5 + 0.5 * facing) });
    }
    ranked.sort((a, b) => b.score - a.score);
    const taken: [x: number, y: number, half: number][] = [[view.x / 2, view.y / 2, 14]]; // 照準
    const panels = [...document.querySelectorAll(PANELS)].filter((node) => node.checkVisibility?.(SEEN) ?? true).map((node) => node.getBoundingClientRect()).filter((box) => box.width > 0);
    const out: Place[] = [];
    for (const { place } of ranked) {
      if (out.length >= most) break;
      chart.find(place, eye, this.at);
      if (chart.hides?.(this.at, eye)) continue;
      const [x, y, z] = this.project(camera, view);
      const half = 0.5 * place.title.length * (place.famous ? 12 : 7.4) + 8;
      if (z > 1 || x < half || x > view.x - half || y < 40 || y > view.y - 90) continue;
      if (taken.some(([a, b, w]) => Math.abs(a - x) < w + half && Math.abs(b - y) < 24)) continue;
      if (panels.some((box) => x + half > box.left && x - half < box.right && y + 10 > box.top && y - 10 < box.bottom)) continue;
      taken.push([x, y, half]);
      out.push(place);
    }
    return out;
  }

  private draw(places: readonly Place[], camera: THREE.PerspectiveCamera, view: THREE.Vector2): void {
    while (this.pool.length < places.length) this.pool.push(this.layer.appendChild(document.createElement('span')));
    this.pool.forEach((label, i) => {
      const place = places[i];
      label.style.display = place ? '' : 'none';
      if (!place) return;
      this.chart!.find(place, camera.position, this.at);
      const [x, y] = this.project(camera, view);
      label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      if (label.textContent !== place.title) label.textContent = place.title;
      label.classList.toggle('famous', place.famous);
    });
  }
}
