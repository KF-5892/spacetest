"""地球と火星の磁場の係数を、小さなファイルにまとめる。ほかの天体の係数は少ないので、src/sky/magnetism.ts に直接書いてある。

  python magnetism.py <IGRF14.shc> <火星の係数の表> ../../public/planets

- 地球: 国際標準地球磁場 IGRF-14(https://doi.org/10.5281/zenodo.14012303)。1900〜2030年の5年ごと、13次まで
- 火星: Langlais ほか(2019)の付録の表。1行に n m g h を並べたもの。134次まで
どちらも整数に直し、地球は前の年代との差にして、桁ごとに分けて圧縮する。読むのは src/sky/magnetism.ts の numbers()
"""
import sys
import zlib
from pathlib import Path

import numpy as np

EARTH = 0.01  # 整数1の大きさ(nT)
MARS = 0.0001


def pack(values, path):
    """整数の列を、桁(8ビット)ごとに並べかえて圧縮する"""
    planes = np.frombuffer(np.asarray(values, '<i4').tobytes(), 'u1').reshape(-1, 4).T
    packer = zlib.compressobj(9, zlib.DEFLATED, -15)
    data = packer.compress(planes.tobytes()) + packer.flush()
    path.write_bytes(data)
    print(f'{path.name}: {len(values)}個、{len(data)}バイト')


def earth(source):
    """g10 g11 h11 g20 … の順に、年代ごとの値を並べる"""
    lines = [line.split() for line in open(source) if not line.startswith('#')]
    years = [float(x) for x in lines[1]]
    assert years == [1900 + 5 * i for i in range(27)], years
    table = {(int(n), int(m)): [float(x) for x in rest] for n, m, *rest in lines[2:]}
    order = [(n, sign * m) for n in range(1, 14) for m in range(n + 1) for sign in ((1, -1) if m else (1,))]
    assert len(order) == len(table) == 195
    out = []
    for key in order:
        steps = np.round(np.array(table[key]) / EARTH).astype(int)
        assert np.abs(steps * EARTH - table[key]).max() < 1e-6, key
        out += [steps[0], *np.diff(steps)]
    return out


def mars(source):
    """g10 g11 h11 g20 … の順"""
    rows = np.loadtxt(source)
    table = {(int(n), int(m)): (g, h) for n, m, g, h in rows}
    out = []
    for n in range(1, 135):
        for m in range(n + 1):
            g, h = table[n, m]
            out += [g] if m == 0 else [g, h]
    return np.round(np.array(out) / MARS).astype(int)


if __name__ == '__main__':
    shc, table, folder = sys.argv[1:]
    pack(earth(shc), Path(folder) / 'earth-field.bin')
    pack(mars(table), Path(folder) / 'mars-field.bin')
