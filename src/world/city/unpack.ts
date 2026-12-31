// 街のデータ(tools/earth/city.py が書いたもの)の読み取り。同じ種類の数が1列に並んでいる

export const STEP = 0.2; // 建物や道路の座標の刻み(m)

export class Lane {
  private readonly bytes: Uint8Array;
  private at = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  get done(): boolean {
    return this.at >= this.bytes.length;
  }

  byte(): number {
    return this.bytes[this.at++];
  }

  whole(): number {
    let n = 0;
    for (let scale = 1; ; scale *= 128) {
      const b = this.bytes[this.at++];
      n += (b & 127) * scale;
      if (b < 128) return n;
    }
  }

  signed(): number {
    const n = this.whole();
    return n & 1 ? -(n + 1) / 2 : n / 2;
  }
}

// 先頭に並んだ count 個の長さに従って、中身を切り分ける
export function sections(bytes: Uint8Array, count: number): Uint8Array[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  let at = 4 * count;
  return Array.from({ length: count }, (_, i) => bytes.subarray(at, (at += view.getUint32(4 * i, true))));
}

export function lanes(bytes: Uint8Array, count: number): Lane[] {
  return sections(bytes, count).map((part) => new Lane(part));
}

export async function inflate(packed: ArrayBuffer): Promise<Uint8Array> {
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// 建物の見た目の種類
export const HOUSE = 0, SHOP = 1, FLATS = 2, OFFICE = 3, GLASS = 4, MASONRY = 5, STONE = 6, SHED = 7, MONUMENT = 8, CANOPY = 9, PALACE = 10; // PALACE は、1階に店のない石造り(宮殿や役所、学校)

export interface Building {
  kind: number;
  rings: Float32Array[]; // 外側の輪と、中庭の輪。x, z の順で、単位は m
  low: number;           // 足もとからの高さ
  high: number;
  base: number;          // 足もとの標高
  colour: number;        // 壁の色(RGB565)。分からなければ -1
  roof: number;          // 屋根の形。分からなければ -1
  rise: number;          // 屋根の高さ。平らな屋根では、0 より大きければ、階段室なども形に含まれている
  turn: number;          // 屋根の向き(ラジアン、北から時計回り)。分からなければ NaN
  group: number;         // 同じ建物の部分どうしに共通の番号。1つでできた建物は -1
  tint: number;          // 屋根の色の番号
}

export function readBuildings(bytes: Uint8Array): Building[] {
  const [flags, sizes, holes, starts, points, highs, bases, lows, colours, roofs, tints] = lanes(bytes, 11);
  const out: Building[] = [];
  let [x, z, base] = [0, 0, 0];
  while (!flags.done) {
    const flag = flags.byte();
    const counts = [sizes.whole()];
    if (flag & 64) for (let k = holes.whole(); k > 0; k--) counts.push(holes.whole());
    x += starts.signed();
    z += starts.signed();
    let [px, pz] = [x, z];
    const rings = counts.map((n, k) => {
      const ring = new Float32Array(2 * n);
      for (let i = 0; i < n; i++) {
        if (k > 0 || i > 0) {
          px += points.signed();
          pz += points.signed();
        }
        ring[2 * i] = px * STEP;
        ring[2 * i + 1] = pz * STEP;
      }
      return ring;
    });
    const high = highs.whole() / 4;
    base += bases.signed();
    const low = flag & 16 ? lows.whole() / 4 : 0;
    const colour = flag & 32 ? colours.byte() | (colours.byte() << 8) : -1;
    let [roof, rise, turn, group] = [-1, 0, NaN, -1];
    if (flag & 128) {
      const shape = roofs.byte();
      roof = (shape & 15) === 15 ? -1 : shape & 15;
      rise = roofs.whole() / 4;
      const angle = roofs.byte();
      if (shape & 16) turn = (angle / 128) * Math.PI;
      if (shape & 32) group = roofs.byte();
    }
    out.push({ kind: flag & 15, rings, low, high, base: base / 4, colour, roof, rise, turn, group, tint: tints.byte() });
  }
  return out;
}

export interface Road {
  code: number;
  width: number;
  gapped: [boolean, boolean]; // 両端が交差点か
  line: Float32Array;
}

export function readRoads(bytes: Uint8Array): Road[] {
  const [codes, widths, sizes, points] = lanes(bytes, 4);
  const out: Road[] = [];
  let [x, z] = [0, 0];
  while (!codes.done) {
    const code = codes.byte();
    const line = new Float32Array(2 * sizes.whole());
    for (let i = 0; i < line.length; i += 2) {
      line[i] = (x += points.signed()) * STEP;
      line[i + 1] = (z += points.signed()) * STEP;
    }
    out.push({ code: code & 31, width: widths.byte() / 4, gapped: [(code & 32) > 0, (code & 64) > 0], line });
  }
  return out;
}

// 公園や水面のように、広がりのある地面。value は、公園などでは種類、水面では標高(0.25m単位)
export interface Plot {
  value: number;
  rings: Float32Array[];
}

export function readPlots(bytes: Uint8Array): Plot[] {
  const [values, sizes, points] = lanes(bytes, 3);
  const out: Plot[] = [];
  let [x, z] = [0, 0];
  while (!values.done) {
    const value = values.whole();
    const counts = Array.from({ length: sizes.whole() }, () => sizes.whole());
    const rings = counts.map((n) => {
      const ring = new Float32Array(2 * n);
      for (let i = 0; i < ring.length; i += 2) {
        ring[i] = (x += points.signed()) * STEP;
        ring[i + 1] = (z += points.signed()) * STEP;
      }
      return ring;
    });
    out.push({ value, rings });
  }
  return out;
}

export interface Trees {
  spots: Float32Array; // 地図に載っている木の位置
  shade: Uint8Array;   // 20m 四方ごとの、木に覆われた割合(0..15)
}

export function readTrees(bytes: Uint8Array): Trees {
  const [points, rest] = sections(bytes, 2);
  const lane = new Lane(points);
  const spots: number[] = [];
  let [x, z] = [0, 0];
  while (!lane.done) spots.push((x += lane.signed()) * 0.5, (z += lane.signed()) * 0.5);
  return { spots: new Float32Array(spots), shade: rest };
}

// 高架の道路や線路、橋。座標は街の中心から測る
export interface Ribbon {
  code: number;
  width: number;
  line: Float32Array;   // x, 標高, z
  overWater: boolean[]; // それぞれの点が、水の上にあるか
}

export function readRibbons(bytes: Uint8Array): Ribbon[] {
  const [codes, widths, sizes, points, heights] = lanes(bytes, 5);
  const out: Ribbon[] = [];
  let [x, z, y] = [0, 0, 0];
  while (!codes.done) {
    const n = sizes.whole();
    const line = new Float32Array(3 * n);
    const overWater: boolean[] = [];
    for (let i = 0; i < n; i++) {
      line[3 * i] = (x += points.signed()) / 4;
      line[3 * i + 2] = (z += points.signed()) / 4;
      const step = heights.signed();
      overWater.push((step & 1) !== 0);
      line[3 * i + 1] = (y += (step - (step & 1)) / 2) / 4;
    }
    out.push({ code: codes.byte(), width: widths.byte() / 4, line, overWater });
  }
  return out;
}
