"""近づいたときに読み込む細かい地図(tiles.py)が、全球の地図・標高・地名と、同じ場所を指しているかを確かめる。

  python check_tiles.py ../../public/planets [mercury venus earth moon mars]

1. 縮めた区画を、全球の地図の上でずらしながら相関を取る。ずらさないときに、いちばんよく合うか
2. 写真の明暗と、標高から求めた東西の傾きが、いちばんよく合うずれ。光が東西から当たった写真でだけ分かる
3. 標高を、全球の標高(経度3分の1度ごと)と比べる。さらに、クレーターの名前の位置で、縁が底より高いか(check_maps.py の方法)
4. となりの区画との境と、極の図との重なりに、段差がないか
"""
import glob
import json
import os
import sys
import zlib

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

import check_maps
from tiles import COLUMNS, REACH, ROWS, STEEP, disc

SPOTS = [(row, column) for row in (3, 5, 7, 8, 10, 12) for column in range(1, 32, 4)]
SIDE = 11.25
BASE = {('mercury', 'tone'): 'mercury', ('moon', 'tone'): 'moon', ('venus', 'photo'): 'venus-radar'}
LIT = ('mercury', 'moon', 'mars')  # 写真に、日なたと日かげ(火星は、暖かい斜面と冷たい斜面)の写っている天体


def grey(path):
    return np.asarray(Image.open(path).convert('L')).astype(np.float32)


def slope(values, steep):
    t = (values - 128) / 127
    return np.sign(t) * t * t * steep


def down(a, size):
    return a.reshape(size, len(a) // size, size, len(a) // size).mean((1, 3))


def heights(paths):
    """標高の区画をまとめて読む。アプリの src/world/fine.ts と同じ読み方。左・上・左上が先に決まるよう、斜めの列ごとに進める"""
    raw = [np.frombuffer(zlib.decompress(open(path, 'rb').read(), -15), np.uint8) for path in paths]
    n = int(round(((len(raw[0]) - 2) / 2) ** 0.5))
    half = np.array([a[0] | int(a[1]) << 8 for a in raw])[:, None, None]
    code = np.stack([a[2:2 + n * n].astype(np.int32) | a[2 + n * n:].astype(np.int32) << 8 for a in raw]).reshape(-1, n, n)
    change, q = (code >> 1) ^ -(code & 1), np.zeros((len(raw), n + 1, n + 1), np.int32)
    for s in range(2 * n - 1):
        y = np.arange(max(0, s - n + 1), min(n, s + 1))
        x = s - y
        left, up, corner = q[:, y + 1, x], q[:, y, x + 1], q[:, y, x]
        small, large = np.minimum(left, up), np.maximum(left, up)
        guess = np.where(corner >= large, small, np.where(corner <= small, large, left + up - corner))
        q[:, y + 1, x + 1] = change[:, y, x] + np.where(y == 0, left, np.where(x == 0, up, guess))
    return q[:, 1:, 1:] * (half / 2)


def likeness(a, b):
    a, b = a - a.mean(), b - b.mean()
    return float((a * b).sum() / max(np.sqrt((a * a).sum() * (b * b).sum()), 1e-9))


def place(big, small, row, column):
    """全球の地図 big の上で、区画 small をずらして、いちばんよく合うずれと、ずらさないときの相関"""
    n = len(small)
    at = lambda dy, dx: likeness(big[np.ix_(np.arange(n) + row * n + dy, (np.arange(n) + column * n + dx) % big.shape[1])], small)
    best = max((at(dy, dx), dy, dx) for dy in range(-3, 4) for dx in range(-3, 4))
    return best[1:] == (0, 0), at(0, 0)


def drift(a, b, most=8):
    """2枚の模様がいちばんよく合う、b から見た a のずれ(画素)。合い方の強さの山を、放物線で、1画素より細かく読む"""
    n = len(a)
    window = np.outer(np.hanning(n), np.hanning(n))
    a, b = ((c - gaussian_filter(c, 12)) * window for c in (a, b))
    c = np.fft.ifft2(np.fft.fft2(b) * np.conj(np.fft.fft2(a))).real / np.sqrt((a * a).sum() * (b * b).sum())
    near = np.roll(c, (most, most), (0, 1))[:2 * most + 1, :2 * most + 1]
    y, x = np.unravel_index(np.abs(near).argmax(), near.shape)
    f = lambda j, i: near[j, i] * np.sign(near[y, x])
    if not (0 < y < 2 * most and 0 < x < 2 * most):
        return None
    top = lambda p, q, r: 0.5 * (p - r) / (p - 2 * q + r)
    return f(y, x), x - most + top(f(y, x - 1), f(y, x), f(y, x + 1)), y - most + top(f(y - 1, x), f(y, x), f(y + 1, x))


def positions(root, body):
    fine = f'{root}/fine/{body}'
    for (one, name), base in BASE.items():
        if one == body:
            big = grey(f'{root}/{base}.webp')
            found = [place(big, down(grey(f'{fine}/{name}/{r:02d}-{c:02d}.webp'), big.shape[1] // 32), r, c) for r, c in SPOTS]
            print(f'  {name} と {base}.webp: ずれなし {sum(ok for ok, _ in found)}/{len(found)}枚 相関 {np.median([k for _, k in found]):.2f}')
    if body in STEEP:
        both = grey(f'{root}/{body}-slope.webp')
        tall = len(both) // 2
        found = []
        for r, c in SPOTS:
            part = grey(f'{fine}/relief/{r:02d}-{c:02d}.webp')
            found += [place(slope(big, 1), down(slope(small, 1), big.shape[1] // 32), r, c) for big, small in ((both[:tall], part[:512]), (both[tall:], part[512:]))]
        print(f'  relief と {body}-slope.webp: ずれなし {sum(ok for ok, _ in found)}/{len(found)}枚 相関 {np.median([k for _, k in found]):.2f}')
    if body in LIT:
        coarse = None if body in STEEP else grey(f'{root}/{body}-slope.webp')
        found = []
        for r, c in SPOTS:
            picture = grey(f'{fine}/photo/{r:02d}-{c:02d}.webp')
            if coarse is None:
                found.append(drift(slope(grey(f'{fine}/relief/{r:02d}-{c:02d}.webp')[:512], 1), picture))
            else:
                size = coarse.shape[1] // 32
                found.append(drift(slope(coarse[r * size:(r + 1) * size, c * size:(c + 1) * size], 1), down(picture, size)))
        picked = np.array([one for one in found if one and one[0] > 0.25])
        scale = 1 if coarse is None else 16384 // coarse.shape[1]
        east, south = np.median(picked[:, 1:], axis=0) * scale
        print(f'  photo と傾き: 比べられた {len(picked)}/{len(found)}枚 相関 {np.median(picked[:, 0]):.2f} ずれ(区画の画素) 東西 {east:+.2f} 南北 {south:+.2f}')


def levels(root, body):
    fine = f'{root}/fine/{body}/height'
    parts = heights([f'{fine}/{r:02d}-{c:02d}.bin' for r in ROWS for c in COLUMNS])
    n = parts.shape[1]
    grid = np.zeros((16 * n, 32 * n), np.float32)
    grid[2 * n:14 * n] = parts.reshape(12, 32, n, n).transpose(0, 2, 1, 3).reshape(12 * n, 32 * n)
    poles = heights([f'{fine}/n.bin', f'{fine}/s.bin']).astype(np.float32)
    # 全球の標高の、升目ごとの平均
    world = check_maps.heights(f'{root}/{body}-height.bin')
    tall, wide = world.shape
    row, column = ((np.arange(size) + 0.5) * count / size for size, count in ((16 * n, tall), (32 * n, wide)))
    index = (row.astype(int)[:, None] * wide + column.astype(int)[None, :])[2 * n:14 * n].ravel()
    mean = np.bincount(index, grid[2 * n:14 * n].ravel(), tall * wide) / np.maximum(np.bincount(index, minlength=tall * wide), 1)
    used = slice(int(np.ceil(22.5 * tall / 180)) + 1, int(157.5 * tall / 180) - 1)
    off = (mean.reshape(tall, wide) - world)[used]
    print(f'  標高(1升 {2 * np.pi * check_maps.RADIUS[body] / 32 / n if body != "earth" else 40075 / 32 / n:.1f} km)と全球の標高の差: 中央値 {np.median(off):+.1f} m 中央絶対差 {np.median(np.abs(off)):.1f} m')
    inner = grid[2 * n:14 * n]
    found = []
    for name, pick, best in (('いちばん高い', np.argmax, max), ('いちばん低い', np.argmin, min)):
        r, c = np.unravel_index(pick(inner), inner.shape)
        away, x, y = disc(poles.shape[1])
        spots = [(float(inner[r, c]), 90 - (r + 0.5 + 2 * n) * 180 / 16 / n, (c + 0.5) * 360 / 32 / n - 180)]
        for picture, pole in zip(poles, (1, -1)):
            seen = np.where(away < 22.5 / REACH, picture, picture[len(picture) // 2, len(picture) // 2])
            j, i = np.unravel_index(pick(seen), seen.shape)
            spots.append((float(seen[j, i]), pole * (90 - away[j, i] * REACH), float(np.degrees(np.arctan2(y[j, i], x[j, i])))))
        height, lat, lon = best(spots)
        found.append(f'{name}升 {height:,.0f} m(緯度{lat:.1f}度・経度{lon:.1f}度)')
    print('  ' + '、'.join(found))
    if body != 'earth':
        with open(f'{root}/{body}-names.json', encoding='utf-8') as file:
            rows = json.load(file)
        check_maps.craters(body, grid, rows['places'] if isinstance(rows, dict) else rows)
    # 区画の境: となりの区画との差が、区画の中のとなりどうしの差の、何倍か
    across, along = np.abs(np.diff(inner, axis=1)), np.abs(np.diff(inner, axis=0))
    seam = lambda change, axis: change.take(range(n - 1, change.shape[axis], n), axis).mean() / change.mean()
    # 極の図と、緯度62〜66度で重なる所
    lat, lon = np.meshgrid(np.linspace(62, 66, 40), np.arange(0, 360, 0.5), indexing='ij')
    gaps = []
    for picture, pole in zip(poles, (1, -1)):
        turn = (90 - lat) / REACH
        size = len(picture)
        at = [(0.5 + 0.5 * turn * part(np.radians(lon))) * size - 0.5 for part in (np.sin, np.cos)]
        gaps.append(map_coordinates(picture, at, order=1) - check_maps.read(grid, pole * lat, lon))
    print(f'  区画の境の差: 中のとなりどうしの {seam(across, 1):.2f}倍(東西) {seam(along, 0):.2f}倍(南北)、極の図との差: 中央値 {np.median(gaps):+.1f} m 中央絶対差 {np.median(np.abs(gaps)):.1f} m')


def joints(root, body):
    """絵の、区画の境。細かい模様をならした明るさの段差(256段で)"""
    level = lambda step: np.abs(np.convolve(step, np.full(32, 1 / 32), 'valid')).mean()
    for folder in sorted(glob.glob(f'{root}/fine/{body}/*')):
        name = os.path.basename(folder)
        if name == 'height':
            continue
        edge, inside = [], []
        for r, c in SPOTS:
            a, b = (grey(f'{folder}/{r:02d}-{(c + k) % 32:02d}.webp')[:512] for k in (0, 1))
            edge.append(level(a[:, -1] - b[:, 0]))
            inside.append(level(a[:, -3] - a[:, -2]))
        print(f'  {name} の区画の境の段差: {np.median(edge):.1f}段(区画の中の、となりどうしは {np.median(inside):.1f}段)')


if __name__ == '__main__':
    root, *bodies = sys.argv[1:]
    for body in bodies or ('mercury', 'venus', 'earth', 'moon', 'mars'):
        print(body)
        positions(root, body)
        levels(root, body)
        joints(root, body)
