"""できあがった地図・標高・起伏・地名が、同じ場所を指しているかを確かめる。

  python check_maps.py ../../public/planets

1. クレーターの名前の位置で、標高の升目の縁(半径の0.9〜1.1倍)が、底(0.6倍より内側)より高いか。
   位置を東西南北へずらしながら全部を平均し、差がいちばん大きくなるずらし方を、地図と地名の位置のずれとする
2. 起伏の画像が、標高の升目の勾配と合っているか
3. 月の海は暗い、金星の大陸は高い、といった決まりが、名前の位置で成り立つか。
   経度を180度ずらす・東西を逆にする・南北を逆にする、という並べ違いとも比べる
"""
import json
import sys
import zlib

import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates

from rocks import RADIUS, STEEP

SHIFTS = np.arange(-1.0, 1.01, 0.1)  # 度
TURN = np.arange(0, 2 * np.pi, np.pi / 18)
WRONG = {'経度180度ずれ': lambda lat, lon: (lat, lon + 180), '東西が逆': lambda lat, lon: (lat, -lon), '南北が逆': lambda lat, lon: (-lat, lon)}
SEA = ('Mare ', 'Sinus ', 'Syrtis ')
# 惑星、地図、選ぶ地形(種類の記号か、名前の始まり)、まわりより明るい(高い)なら+1
RULES = [
    ('moon', 'moon.webp', ('ME', 'OC'), -1), ('mars', 'mars.webp', SEA, -1),
    ('mercury', 'mercury.webp', ('FA',), 1), ('mercury', 'mercury-strong.webp', ('FA',), 1), ('venus', 'venus-radar.webp', ('TE', 'MO'), 1),
    ('venus', 'venus-height.bin', ('TA', 'RE', 'MO', 'TE'), 1), ('venus', 'venus-height.bin', ('PL',), -1),
]


def heights(path, wide=1080, tall=540, step=20):
    """rocks.heights() の逆。アプリの src/world/mapped.ts と同じ読み方"""
    raw = np.frombuffer(zlib.decompress(open(path, 'rb').read(), -15), np.uint8).astype(np.uint16)
    change = (raw[:wide * tall] | raw[wide * tall:] << 8).astype(np.int16).astype(np.int32).reshape(tall, wide)
    change[:, 0] = np.cumsum(change[:, 0])
    return (np.cumsum(change, axis=1) * step).astype(np.float32)


def read(grid, lat, lon):
    tall, wide = grid.shape
    return map_coordinates(grid, [(90 - lat) / 180 * tall - 0.5, ((lon + 180) % 360) / 360 * wide - 0.5], order=1, mode='grid-wrap')


def ring(grid, lat, lon, reach):
    """中心から角度 reach(度)の円の上の、平均"""
    lat, lon, reach = (np.asarray(a)[:, None] for a in (lat, lon, reach))
    return read(grid, lat + reach * np.sin(TURN), lon + reach * np.cos(TURN) / np.cos(np.radians(lat))).mean(1)


def craters(kind, grid, rows):
    cell = np.radians(180 / grid.shape[0]) * RADIUS[kind]  # 1升の大きさ(km)
    picked = np.array([row[1:4] for row in rows if row[4] == 'AA' and abs(row[1]) < 60 and 5 * cell < row[3] < 600], float).reshape(-1, 3)
    if len(picked) < 10:
        return print(f'{kind:8s} 標高: 比べられる大きさのクレーターが{len(picked)}個しかない')
    lat, lon, half = picked[:, 0], picked[:, 1], np.degrees(picked[:, 2] / 2 / RADIUS[kind])

    def depth(east, north):
        level = lambda share: ring(grid, lat + north, lon + east / np.cos(np.radians(lat)), half * share)
        return np.mean([level(s) for s in (0.9, 1.0, 1.1)], 0) - np.mean([level(s) for s in (0.1, 0.25, 0.4, 0.5, 0.6)], 0)
    table = np.array([[np.median(depth(east, north)) for east in SHIFTS] for north in SHIFTS])
    weight = np.clip(table - 0.8 * table.max(), 0, None)
    north, east = weight.sum(1) @ SHIFTS / weight.sum(), weight.sum(0) @ SHIFTS / weight.sum()
    here = depth(0, 0)
    print(f'{kind:8s} 標高: クレーター{len(picked):4d}個のうち、縁が底より高いもの{np.mean(here > 0):.1%} 深さの中央値{np.median(here):.0f}m '
          f'ずれ 東へ{east:+.2f}度・北へ{north:+.2f}度(1升は{180 / grid.shape[0]:.2f}度)')


def slopes(kind, folder, grid):
    pack = Image.open(f'{folder}/{kind}-slope-small.webp').convert('L')
    t = (np.asarray(pack.resize((1080, 1080), Image.BOX), float) - 128) / 127
    east, north = t[:540], t[540:]
    step = np.radians(180 / 540) * RADIUS[kind] * 1000
    lat = np.radians(90 - (np.arange(540) + 0.5) / 3)[:, None]
    use = np.abs(lat[:, 0]) < np.radians(70)
    root = lambda a: np.sign(a) * np.sqrt(np.abs(a) / STEEP[kind])
    real = (root((np.roll(grid, -1, 1) - np.roll(grid, 1, 1)) / (2 * step * np.cos(lat))), root(-np.gradient(grid, axis=0) / step))
    print(f'{kind:8s} 起伏: 標高の勾配との相関 東{np.corrcoef(east[use].ravel(), real[0][use].ravel())[0, 1]:+.2f} 北{np.corrcoef(north[use].ravel(), real[1][use].ravel())[0, 1]:+.2f}')


def main(folder):
    names = {kind: json.load(open(f'{folder}/{kind}-names.json')) for kind in RADIUS}
    for kind in RADIUS:
        grid = heights(f'{folder}/{kind}-height.bin')
        craters(kind, grid, names[kind])
        slopes(kind, folder, grid)
    for kind, file, which, sign in RULES:
        grid = heights(f'{folder}/{file}') if file.endswith('.bin') else np.asarray(Image.open(f'{folder}/{file}').convert('L').resize((2048, 1024), Image.BOX), np.float32)
        rows = [row for row in names[kind] if abs(row[1]) < 75 and (row[4] in which or row[0].startswith(tuple(w for w in which if len(w) > 2)))]
        lat, lon, half = np.array([[row[1], row[2], min(np.degrees(row[3] / 2 / RADIUS[kind]), 12)] for row in rows], float).T
        band = np.array([grid[max(0, int((90 - a) / 180 * grid.shape[0]) - 1)].mean() for a in lat])  # 同じ緯度の平均
        spread = grid.std()

        def score(lat, lon):
            return sign * (np.mean([ring(grid, lat, lon, half * s) for s in (0, 0.2, 0.4)], 0) - band) / spread
        here = score(lat, lon)
        others = '、'.join(f'{name}{score(*turn(lat, lon)).mean():+.2f}' for name, turn in WRONG.items())
        print(f'{kind:8s} {file}: {"・".join(w.strip() for w in which)} {len(rows)}か所のうち、まわりより{"明るい" if sign > 0 else "暗い"}(高低)もの{np.mean(here > 0):.0%} 差は標準偏差の{here.mean():+.2f}倍(並べ違いなら {others})')


if __name__ == '__main__':
    main(sys.argv[1])
