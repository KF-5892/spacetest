import * as THREE from 'three';
import type { Place } from '../sky/names';
import type { MappedGlobe } from '../world/mapped';

// 惑星の上に重ねる地名(FR-72)。見えている側の、画面でほどよい大きさに見える地形を、重ならないように選ぶ

const REFRESH = 0.25; // 選び直す間隔(秒)
const LEAST = 26;     // これより小さく見える地形の名前は出さない(px)
// 地名が重ならないようにする表示
const PANELS = '#toolbar button, #sound summary, .fi-target, #landings, #map, #map-tools, #readout, .fi-actions button, .fi-keys, .fi-touch, #card, #console, .marker';
const SEEN: CheckVisibilityOptions = { opacityProperty: true, visibilityProperty: true };

interface Spot {
  place: Place;
  at: THREE.Vector3; // 惑星に固定した座標での位置
  up: THREE.Vector3;
}

export class PlaceLabels {
  private readonly layer = document.getElementById('place-layer')!;
  private readonly pool: HTMLElement[] = [];
  private spots: Spot[] = [];
  private shown: Spot[] = [];
  private globe: MappedGlobe | null = null;
  private wait = 0;
  private readonly eye = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly turn = new THREE.Matrix4();

  // どの惑星の地名を出すか。出さないときは null
  use(globe: MappedGlobe | null, places: readonly Place[]): void {
    this.globe = globe;
    this.wait = 0;
    this.spots = globe ? places.map((place) => {
      const at = globe.place(place.lat, place.lon, new THREE.Vector3());
      return { place, at, up: at.clone().normalize() };
    }) : [];
  }

  // on が false の間は、すべて隠す
  update(dt: number, camera: THREE.PerspectiveCamera, view: THREE.Vector2, on: boolean): void {
    const { globe } = this;
    if (!globe || !on) {
      if (this.shown.length) this.draw(this.shown = [], camera, view);
      return;
    }
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = REFRESH;
      this.shown = this.pick(globe, camera, view);
    }
    this.draw(this.shown, camera, view);
  }

  private project(spot: Spot, camera: THREE.PerspectiveCamera, view: THREE.Vector2): [x: number, y: number, z: number] {
    const p = this.at.copy(spot.at).applyMatrix4(this.globe!.group.matrixWorld).project(camera);
    return [(p.x * 0.5 + 0.5) * view.x, (-p.y * 0.5 + 0.5) * view.y, p.z];
  }

  private pick(globe: MappedGlobe, camera: THREE.PerspectiveCamera, view: THREE.Vector2): Spot[] {
    const eye = this.eye.copy(camera.position).applyMatrix4(this.turn.copy(globe.group.matrixWorld).invert());
    const zoom = view.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const most = view.x * view.y > 600000 ? 16 : 8;
    const ranked: { spot: Spot; score: number }[] = [];
    for (const spot of this.spots) {
      const way = this.at.copy(eye).sub(spot.at);
      const far = way.length();
      const facing = way.dot(spot.up) / far;
      if (facing < 0.25) continue; // 裏側と、縁の近く
      const wide = (Math.max(spot.place.size, 1) / (globe.radius * 127.42) / far) * zoom;
      const seen = wide * (spot.place.famous ? 2.6 : 1);
      if (seen < LEAST || wide > view.y * 1.6) continue;
      ranked.push({ spot, score: Math.min(seen, 260) * (0.5 + 0.5 * facing) });
    }
    ranked.sort((a, b) => b.score - a.score);
    const taken: [x: number, y: number, half: number][] = [[view.x / 2, view.y / 2, 14]]; // 照準
    const panels = [...document.querySelectorAll(PANELS)].filter((node) => node.checkVisibility?.(SEEN) ?? true).map((node) => node.getBoundingClientRect()).filter((box) => box.width > 0);
    const out: Spot[] = [];
    for (const { spot } of ranked) {
      if (out.length >= most) break;
      const [x, y, z] = this.project(spot, camera, view);
      const half = 0.5 * spot.place.title.length * (spot.place.famous ? 12 : 7.4) + 8;
      if (z > 1 || x < half || x > view.x - half || y < 40 || y > view.y - 90) continue;
      if (taken.some(([a, b, w]) => Math.abs(a - x) < w + half && Math.abs(b - y) < 24)) continue;
      if (panels.some((box) => x + half > box.left && x - half < box.right && y + 10 > box.top && y - 10 < box.bottom)) continue;
      taken.push([x, y, half]);
      out.push(spot);
    }
    return out;
  }

  private draw(spots: readonly Spot[], camera: THREE.PerspectiveCamera, view: THREE.Vector2): void {
    while (this.pool.length < spots.length) this.pool.push(this.layer.appendChild(document.createElement('span')));
    this.pool.forEach((label, i) => {
      const spot = spots[i];
      label.style.display = spot ? '' : 'none';
      if (!spot) return;
      const [x, y] = this.project(spot, camera, view);
      label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      if (label.textContent !== spot.place.title) label.textContent = spot.place.title;
      label.classList.toggle('famous', spot.place.famous);
    });
  }
}
