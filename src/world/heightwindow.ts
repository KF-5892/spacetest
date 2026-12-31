import * as THREE from 'three';

function mod(v: number, n: number): number {
  return ((v % n) + n) % n;
}

// 高さ関数から、カメラの周りの高さだけを飛びながら計算して持つ。端も繰り返しもない地形に使う。
// 段ごとに n×n の格子点を持ち、配列を輪のように使い回して、動いた分の行と列だけを計算し直す。
export class HeightWindow {
  readonly texture: THREE.DataArrayTexture;
  // 段ごとに xy=カメラから見た中心の位置, zw=中心の格子点が配列のどこにあるか。
  // 位置をカメラ基準で渡すので、原点からどれだけ離れてもGPUの単精度で地面が震えない
  readonly placement: THREE.Vector4[];
  private readonly height: (x: number, z: number, spacing: number) => number;
  private readonly cell: number;
  private readonly n: number;
  private readonly data: Float32Array<ArrayBuffer>;
  private readonly centers: { i: number; j: number }[] = [];

  // height には、その段の格子間隔も渡す
  constructor(height: (x: number, z: number, spacing: number) => number, cell: number, levels: number, n: number) {
    this.height = height;
    this.cell = cell;
    this.n = n;
    this.data = new Float32Array(n * n * levels);
    this.texture = new THREE.DataArrayTexture(this.data, n, n, levels);
    this.texture.format = THREE.RedFormat;
    this.texture.type = THREE.FloatType;
    this.placement = Array.from({ length: levels }, () => new THREE.Vector4());
  }

  // first より細かい段は、描かないものとして計算しない
  follow(x: number, z: number, first = 0): void {
    this.placement.forEach((place, level) => {
      if (level < first) return;
      const s = this.cell * 2 ** level;
      // 中心を偶数番目の格子点に限る。1段粗い格子と点がそろい、頂点が地形の同じ場所に乗り続ける
      const i = Math.floor(x / (s * 2)) * 2;
      const j = Math.floor(z / (s * 2)) * 2;
      this.fill(level, s, i, j);
      place.set(i * s - x, j * s - z, mod(i, this.n), mod(j, this.n));
    });
  }

  private fill(level: number, s: number, ci: number, cj: number): void {
    const { n, data, centers } = this;
    const last = centers[level];
    if (last && last.i === ci && last.j === cj) return;
    const r = n / 2;
    for (let j = cj - r; j < cj + r; j++) {
      const row = (level * n + mod(j, n)) * n;
      const known = last !== undefined && j >= last.j - r && j < last.j + r;
      for (let i = ci - r; i < ci + r; i++) {
        if (known && i >= last.i - r && i < last.i + r) {
          i = last.i + r - 1; // 計算済みの範囲を飛ばす
          continue;
        }
        data[row + mod(i, n)] = this.height(i * s, j * s, s);
      }
    }
    centers[level] = { i: ci, j: cj };
    this.texture.addLayerUpdate(level);
    this.texture.needsUpdate = true;
  }
}
