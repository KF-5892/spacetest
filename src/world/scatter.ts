import * as THREE from 'three';
import { seededRandom } from './heightfield';

function mod(v: number, n: number): number {
  return ((v % n) + n) % n;
}

export interface ScatterOptions {
  tile: number;     // タイルの一辺
  range: number;    // カメラから何mまで並べるか
  detail?: number[]; // 形を粗くしていく距離。形の数より1つ少ない
  capacity: number; // 同時に描く数の上限
  bulk: number;     // 物1つの、中心からの広がりの最大(影を含む)
  salt: number;     // 並べる物ごとに変える乱数の種
  period?: number;  // 地形が繰り返す地表では、その周期(タイルの整数倍)
  // タイル1枚ぶんの物を決める。(x0, z0) はタイルの角。put には角からの位置と、残りの値を渡す
  fill(x0: number, z0: number, rand: () => number, put: (...values: number[]) => void): void;
}

// 視野を真上から見た扇形。高さを問わず、この外にある物は画面に映らない
export class ViewWedge {
  // 視野の両端の方角。x 軸から z 軸へ回る角度で、from ≦ to
  from = 0;
  to = 2 * Math.PI;
  coarse = false; // 物の形を、1段粗くして描く
  private readonly inward = [new THREE.Vector2(), new THREE.Vector2()]; // 両端の辺の、内側を向く法線
  private allAround = true; // 真上か真下が画面に入っていて、どの方角の物も映りうる
  private readonly ray = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();

  update(camera: THREE.PerspectiveCamera, coarse: boolean): void {
    this.coarse = coarse;
    const { ray, turn, inward } = this;
    const m = camera.projectionMatrix.elements;
    const [w, h] = [1 / m[0], 1 / m[5]]; // 正面までの距離を1としたときの、画面の端までの幅と高さ
    ray.set(0, 1, 0).applyQuaternion(turn.copy(camera.quaternion).conjugate());
    this.allAround = Math.abs(ray.x) <= Math.abs(ray.z) * w && Math.abs(ray.y) <= Math.abs(ray.z) * h;
    if (this.allAround) {
      this.from = 0;
      this.to = 2 * Math.PI;
      return;
    }

    ray.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const front = Math.atan2(ray.z, ray.x);
    this.from = this.to = front;
    for (const [x, y] of [[-w, -h], [w, -h], [-w, h], [w, h]]) {
      ray.set(x, y, -1).applyQuaternion(camera.quaternion);
      const aside = Math.atan2(ray.z, ray.x) - front;
      const angle = front + aside - 2 * Math.PI * Math.round(aside / (2 * Math.PI));
      this.from = Math.min(this.from, angle);
      this.to = Math.max(this.to, angle);
    }
    inward[0].set(-Math.sin(this.from), Math.cos(this.from));
    inward[1].set(Math.sin(this.to), -Math.cos(this.to));
  }

  // カメラから見て (x, z) にある、半径 radius の物が映りうるか
  sees(x: number, z: number, radius: number): boolean {
    const [a, b] = this.inward;
    return this.allAround || (a.x * x + a.y * z > -radius && b.x * x + b.y * z > -radius);
  }
}

interface Placed {
  items: number[];
  x: number; // カメラのいるタイルの角から見た位置
  z: number;
  lod: number;
  seen: boolean;
}

// 地面に置く物を、カメラの周りのタイルごとに並べる。果てのない大地でも置けるよう、近づいたタイルだけを作る。
// タイルの中身は位置だけから決まるので、離れて戻っても同じ物が同じ場所にある。
// 物1つにつき値は4つか8つ。先頭の2つが位置で、シェーダには属性 place と detail として渡る
export class Scatter {
  // 近くで描く細かい形から、遠くで描く粗い形の順
  readonly geometries: THREE.InstancedBufferGeometry[];
  // 並べる基準点の、カメラから見た位置。どれだけ遠くへ飛んでも、GPUの単精度で物が震えない
  readonly origin = { value: new THREE.Vector2() };
  private readonly options: ScatterOptions;
  private readonly stride: number;
  private readonly buffers: THREE.InstancedInterleavedBuffer[];
  private readonly drawn: THREE.InstancedBufferGeometry[][] = [];
  private tiles = new Map<string, number[]>();
  private placed: Placed[] = [];
  private cx = NaN;
  private cz = NaN;
  private coarse = false;

  constructor(shapes: THREE.BufferGeometry[], stride: 4 | 8, options: ScatterOptions) {
    this.options = options;
    this.stride = stride;
    this.buffers = shapes.map(() => new THREE.InstancedInterleavedBuffer(new Float32Array(options.capacity * stride), stride).setUsage(THREE.DynamicDrawUsage));
    this.geometries = this.instance(shapes);
  }

  // 同じ物を、別の形でも描く。shapes は細かい順で、数は geometries と同じにする
  instance(shapes: THREE.BufferGeometry[]): THREE.InstancedBufferGeometry[] {
    const geometries = shapes.map((shape, i) => {
      const geometry = new THREE.InstancedBufferGeometry();
      geometry.setIndex(shape.index);
      for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
      geometry.setAttribute('place', new THREE.InterleavedBufferAttribute(this.buffers[i], 4, 0));
      if (this.stride === 8) geometry.setAttribute('detail', new THREE.InterleavedBufferAttribute(this.buffers[i], 4, 4));
      geometry.instanceCount = 0;
      return geometry;
    });
    this.drawn.push(geometries);
    return geometries;
  }

  // カメラが (x, z) へ動いた。view を渡すと、映りうるタイルの物だけを描く
  follow(x: number, z: number, view?: ViewWedge): void {
    const { tile, bulk } = this.options;
    const cx = Math.floor(x / tile);
    const cz = Math.floor(z / tile);
    const coarse = view?.coarse ?? false;
    let changed = cx !== this.cx || cz !== this.cz || coarse !== this.coarse;
    if (changed) this.arrange(cx, cz, coarse);
    const origin = this.origin.value.set(cx * tile - x, cz * tile - z);
    const radius = tile * Math.SQRT1_2 + bulk;
    for (const t of this.placed) {
      const seen = !view || view.sees(origin.x + t.x + tile / 2, origin.y + t.z + tile / 2, radius);
      if (seen !== t.seen) changed = true;
      t.seen = seen;
    }
    if (changed) this.pack();
  }

  // タイルの中身。値が stride 個ずつ並び、位置はタイルの角から測ってある
  itemsIn(tx: number, tz: number): number[] {
    const key = this.key(tx, tz);
    let items = this.tiles.get(key);
    if (!items) this.tiles.set(key, (items = this.create(tx, tz)));
    return items;
  }

  private arrange(cx: number, cz: number, coarse: boolean): void {
    const { tile, range, detail = [] } = this.options;
    const reach = Math.ceil(range / tile);
    const tiles = new Map<string, number[]>();
    this.placed = [];
    for (let dz = -reach; dz <= reach; dz++) {
      for (let dx = -reach; dx <= reach; dx++) {
        // カメラがタイルのどこにいても、これより近くはならない距離
        const nearest = Math.hypot(Math.max(0, Math.abs(dx) - 1), Math.max(0, Math.abs(dz) - 1)) * tile;
        if (nearest > range) continue;
        const items = this.itemsIn(cx + dx, cz + dz);
        tiles.set(this.key(cx + dx, cz + dz), items);
        if (items.length === 0) continue;
        const lod = Math.min(detail.length, detail.filter((d) => nearest >= d).length + (coarse ? 1 : 0));
        this.placed.push({ items, x: dx * tile, z: dz * tile, lod, seen: false });
      }
    }
    this.tiles = tiles;
    this.cx = cx;
    this.cz = cz;
    this.coarse = coarse;
  }

  private pack(): void {
    const { stride, buffers, options: { capacity } } = this;
    const counts = buffers.map(() => 0);
    for (const { items, x, z, lod, seen } of this.placed) {
      if (!seen) continue;
      const data = buffers[lod].array;
      let n = counts[lod];
      for (let k = 0; k < items.length && n < capacity; k += stride, n++) {
        const o = n * stride;
        for (let i = 0; i < stride; i++) data[o + i] = items[k + i];
        data[o] += x;
        data[o + 1] += z;
      }
      counts[lod] = n;
    }
    buffers.forEach((buffer, i) => {
      for (const geometries of this.drawn) geometries[i].instanceCount = counts[i];
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, counts[i] * stride);
      buffer.needsUpdate = true;
    });
  }

  // 地形が繰り返す地表では、1周期ぶん離れたタイルを同じものとして扱う
  private wrap(t: number): number {
    const { tile, period } = this.options;
    return period ? mod(t, period / tile) : t;
  }

  private key(tx: number, tz: number): string {
    return `${this.wrap(tx)},${this.wrap(tz)}`;
  }

  private create(tx: number, tz: number): number[] {
    const { tile, salt, fill } = this.options;
    const x = this.wrap(tx);
    const z = this.wrap(tz);
    const items: number[] = [];
    const seed = Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca77) ^ Math.imul(salt, 0xc2b2ae3d);
    fill(x * tile, z * tile, seededRandom(seed), (...values) => items.push(...values));
    return items;
  }
}
