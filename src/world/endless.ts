import * as THREE from 'three';
import { Heightfield } from './heightfield';

// ============================================================
// 端のない地表の土台(月面と火星で共用)
//  - 地形は周期的な高さ場。1周期ごとに反対側へ折り返すので、どこまでも飛べる
//  - 描画はカメラに追従する入れ子の格子。頂点の高さは、判定(heightAt)と同じ高さ場から引く
// ============================================================

export interface PeriodicTerrain {
  n: number;
  size: number;
  height: Float32Array<ArrayBuffer>;
}

export class EndlessTerrain<T extends PeriodicTerrain> {
  // 折り返しで飛び越えた距離の合計。周期的でない模様を、折り返しの前後でずらさないために使う
  readonly origin = new THREE.Vector2();
  private field: Heightfield | null = null;
  private loading = false;
  private readonly startWorker: () => Worker;
  private readonly build: () => T;
  private readonly onReady: (terrain: T) => void;

  constructor(startWorker: () => Worker, build: () => T, onReady: (terrain: T) => void) {
    this.startWorker = startWorker;
    this.build = build;
    this.onReady = onReady;
  }

  get ready(): boolean {
    return this.field !== null;
  }

  // 生成に1秒近くかかるので、飛行を止めないよう別スレッドで行う
  prepare(): void {
    if (this.loading) return;
    this.loading = true;
    const receive = (t: T) => {
      this.field = new Heightfield(t.n, t.size, t.height);
      this.onReady(t);
    };
    const worker = this.startWorker();
    worker.onmessage = (e: MessageEvent<T>) => {
      worker.terminate();
      receive(e.data);
    };
    worker.onerror = () => {
      worker.terminate();
      receive(this.build());
    };
  }

  heightAt(x: number, z: number): number {
    return this.field ? this.field.at(x, z) : 0;
  }

  confine(pos: THREE.Vector3): void {
    if (!this.field) return;
    const x = this.field.wrap(pos.x);
    const z = this.field.wrap(pos.z);
    this.origin.x += pos.x - x;
    this.origin.y += pos.z - z;
    pos.x = x;
    pos.z = z;
  }

  // 地形と一緒に繰り返す物を、カメラにいちばん近い繰り返しの位置へ移す
  bringNear(pos: THREE.Vector3, camera: THREE.Vector3): void {
    if (!this.field) return;
    pos.x = camera.x + this.field.wrap(pos.x - camera.x);
    pos.z = camera.z + this.field.wrap(pos.z - camera.z);
  }
}

const HALF = 96; // 1段あたりの半径(セル数)

// カメラを中心に、外側ほど粗い格子を入れ子にする。y には格子の間隔を入れ、頂点シェーダで使う。
// 内側の段と接する縁だけは負にして、沈める印にする
function createNestedGrid(cell: number, levels: number): THREE.BufferGeometry {
  const side = HALF * 2 + 1;
  const position = new Float32Array(levels * side * side * 3);
  const index: number[] = [];
  let p = 0;
  for (let level = 0; level < levels; level++) {
    const s = cell * 2 ** level;
    const first = p / 3;
    // 段どうしは最大1セルずれるので、穴を2セル小さくして重ね、継ぎ目に隙間を作らない
    const hole = level === 0 ? 0 : HALF / 2 - 2;
    for (let j = -HALF; j <= HALF; j++) {
      for (let i = -HALF; i <= HALF; i++) {
        const rim = level > 0 && Math.max(Math.abs(i), Math.abs(j)) === hole;
        position[p++] = i * s;
        position[p++] = rim ? -s : s;
        position[p++] = j * s;
      }
    }
    for (let j = -HALF; j < HALF; j++) {
      for (let i = -HALF; i < HALF; i++) {
        if (i >= -hole && i < hole && j >= -hole && j < hole) continue;
        const a = first + (j + HALF) * side + (i + HALF);
        index.push(a, a + side, a + 1, a + 1, a + side, a + side + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setIndex(index);
  return geo;
}

// 頂点シェーダの先頭に付く。liftGrid() は頂点の地形座標 vGround を決め、そこの高さを返す
const GRID_GLSL = /* glsl */ `
uniform sampler2D uHeight;
uniform float uSize;
varying vec2 vGround;
float liftGrid() {
  // 格子の2倍きざみでカメラに追従させ、頂点が地形の同じ場所に乗り続けるようにする(波打ち防止)
  float snap = abs(position.y) * 2.0;
  vGround = position.xz + floor(cameraPosition.xz / snap) * snap;
  float n = float(textureSize(uHeight, 0).x);
  float h = texelFetch(uHeight, ivec2(mod(vGround / uSize * n + 0.5, n)), 0).r;
  // 内側の段と接する縁は1セル分沈めて、その下に隠す。急斜面で縁が浮くと、くぐり抜けた視線に空が映る
  return h + min(position.y, 0.0);
}
`;

export interface GroundShader {
  uniforms: Record<string, THREE.IUniform>;
  vertexShader: string;
  fragmentShader: string;
}

// levels 段の格子で描く地面。最外周はカメラから格子間隔 × 96 × 2^(levels-1) 先になる
export function createEndlessGround(t: PeriodicTerrain, levels: number, shader: GroundShader): THREE.Mesh {
  const height = new THREE.DataTexture(t.height, t.n, t.n, THREE.RedFormat, THREE.FloatType);
  height.needsUpdate = true;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uHeight: { value: height }, uSize: { value: t.size }, ...shader.uniforms },
    vertexShader: GRID_GLSL + shader.vertexShader,
    fragmentShader: shader.fragmentShader,
  });
  const mesh = new THREE.Mesh(createNestedGrid(t.size / t.n, levels), mat);
  mesh.frustumCulled = false; // 頂点はシェーダで動かすので、元の位置による判定は使えない
  return mesh;
}

// 地形1周期分の法線や反射率を入れ、繰り返して貼るテクスチャ
export function createTileTexture(data: Uint8Array<ArrayBuffer>, n: number, format: THREE.PixelFormat): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, n, n, format, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}
