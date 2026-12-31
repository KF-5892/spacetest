"""街の地面。衛星写真、標高、土地の種類を、中心から離れるほど粗い3枚ずつに分けて作る

  python ground.py tokyo

  ground0..2.webp  衛星写真。不透明度は陸の割合で、水面は 0
  cover.webp       土地の種類。赤=木、緑=市街の割合。写真の2枚目と同じ範囲
  cover-wide.webp  同じもの。写真の3枚目と同じ範囲
  land.bin         標高(raw deflate)
"""
import os
import sys
import zlib

import numpy as np
import rasterio
from rasterio.errors import RasterioIOError
from scipy.ndimage import distance_transform_edt, gaussian_filter, grey_opening, label, map_coordinates, median_filter, percentile_filter
from scipy.spatial import cKDTree

import plateau
import sentinel
from places import PLACES, Plane
from sources import CACHE, OUT, elevation, mercator, save_webp

PICTURES = [(10240, 2048), (40960, 2048), (163840, 1024)]  # (中心から端まで m, 画素)
CELLS = [20, 80, 320]  # 標高の間隔(m)。それぞれ 1024 四方
ROOF_LEFT = 4.0
UNITS = [0.2, 1, 4]    # それぞれの、標高の刻み(m)
N = 1024
COPERNICUS = 'https://copernicus-dem-30m.s3.amazonaws.com/{0}/{0}.tif'


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def points(cell, n=N):
    """標高の点の位置。真ん中の点 (n/2, n/2) が、街の中心に乗る"""
    at = (np.arange(n) - n / 2) * cell
    return np.meshgrid(at, at)


def bare(plane, x, z, level):
    """建物や木を含まない標高(アメリカは10m間隔の測量、ほかは人工衛星)"""
    lon, lat = plane.globe(x, z)
    px, py = mercator(lat, lon, level)
    x0, x1 = int(px.min() // 256), int(px.max() // 256) + 1
    y0, y1 = int(py.min() // 256), int(py.max() // 256) + 1
    grid = elevation(level, x0, y0, x1, y1)
    odd = np.abs(grid - median_filter(grid, 5)) > 60  # まれに混じる、とんでもない値
    grid = np.where(odd, median_filter(grid, 9), grid)
    return map_coordinates(grid, [py - y0 * 256 - 0.5, px - x0 * 256 - 0.5], order=1, mode='nearest')


def surface(plane, x, z):
    """建物の屋根や木の上まで含めた標高(Copernicus DEM、30m間隔)"""
    lon, lat = plane.globe(x, z)
    out = np.zeros_like(lon, np.float32)
    for la in range(int(np.floor(lat.min())), int(np.floor(lat.max())) + 1):
        for lo in range(int(np.floor(lon.min())), int(np.floor(lon.max())) + 1):
            here = (np.floor(lat) == la) & (np.floor(lon) == lo)
            if not here.any():
                continue
            name = f"Copernicus_DSM_COG_10_{'N' if la >= 0 else 'S'}{abs(la):02d}_00_{'E' if lo >= 0 else 'W'}{abs(lo):03d}_00_DEM"
            try:
                with rasterio.open(COPERNICUS.format(name)) as f:
                    grid, at = f.read(1), ~f.transform
            except RasterioIOError:
                continue  # 海だけの所には、ファイルがない
            c, r = at * (lon[here], lat[here])
            out[here] = map_coordinates(grid, [r - 0.5, c - 0.5], order=1, mode='nearest')
    return out


def strip_buildings(height, cell, built, water, hills=False):
    """屋根の高さが混じった標高から、地面を推定する。市街では、まわりの低い所を地面とみなす。
    hills=True では、高層ビルの集まりと丘を見分けず、どちらも残す(市街の地面は、あとで測量に合わせるとき)"""
    wide = max(3, int(round(150 / cell)) | 1)
    land = np.where(water > 0.5, np.nan, height)
    near = distance_transform_edt(np.isnan(land), return_distances=False, return_indices=True)
    filled = height[near[0], near[1]]
    low = percentile_filter(filled, 30 if hills else 15, wide)
    # 高層ビルの集まる所は、もっと広い範囲で見ないと地面が見つからない
    broad = grey_opening(low, int(round(560 / cell)) | 1)
    bump = smooth(5, 13, low - broad)
    ground = low if hills else low * (1 - bump) + (broad + 4) * bump
    ground = gaussian_filter(ground, 45 / cell)
    town = gaussian_filter(built, 60 / cell)
    # それでも低い建物の高さがいくらか残る。東京の15地点の実際の標高と比べると、平均で約4m高かった
    return filled * (1 - town) + (ground - ROOF_LEFT) * town


def settle(known, height, x, z, cell):
    """測量された建物の足もとの標高 known=[x, z, 標高] に、地面を合わせる。建物から離れるほど、元の標高に戻す"""
    px, pz, floor = known
    spots = np.stack([px, pz], 1)
    tree = cKDTree(spots)
    # まわりと大きく違うもの(地下の入り口など)を除く
    others = np.sort(np.abs(floor[tree.query(spots, k=9, workers=4)[1]] - floor[:, None]), 1)
    good = others[:, 3] < 3  # 近くの8棟のうち、3棟とは近い高さ
    spots, floor = spots[good], floor[good]
    tree = cKDTree(spots)
    far, near = tree.query(np.stack([x.ravel(), z.ravel()], 1), k=8 if cell < 50 else 32, workers=4)
    weight = np.exp(-(far / max(18, 0.6 * cell)) ** 2) + 1e-9 / (far + 1)
    measured = ((weight * floor[near]).sum(1) / weight.sum(1)).reshape(height.shape)
    gap = far[:, 0].reshape(height.shape)
    # 測量との差を広い範囲でならし、建物の少ない所の補正に使う
    n = height.shape[0]
    c, r = np.round(spots[:, 0] / cell + n / 2).astype(int), np.round(spots[:, 1] / cell + n / 2).astype(int)
    inside = (c >= 0) & (c < n) & (r >= 0) & (r < n)
    at = r[inside] * n + c[inside]
    count = np.bincount(at, minlength=n * n).reshape(n, n).astype(float)
    total = np.bincount(at, weights=floor[inside] - height.ravel()[at], minlength=n * n).reshape(n, n)
    drift = gaussian_filter(total, 150 / cell) / np.maximum(gaussian_filter(count, 150 / cell), 1e-6)
    drift *= 1 - smooth(250, 900, gap)
    trust = 1 - smooth(max(40, cell), max(160, 2.5 * cell), gap)
    return measured * trust + (height + drift) * (1 - trust)


def bank(height, water, cell, lowest):
    """水面の下を、岸の高さでしばらく延ばしてから、水面の高さまで下げる。岸と水面の境は、描くときに切り抜く"""
    wet = water > 0.5
    if not wet.any():
        return height
    if wet.all():
        return np.full_like(height, lowest)
    # 池や湖は、それぞれの高さに水面がある
    pools, count = label(wet)
    levels = np.concatenate([[0], percentile_of(height, pools, count)])
    levels = np.where(levels < lowest + 4, lowest, levels)
    far, (r, c) = distance_transform_edt(wet, return_indices=True)
    level = levels[pools]
    dry = np.maximum(height, lowest + 1.6)
    edge = smooth(60, 200, far * cell)
    return np.where(wet, np.maximum(dry[r, c], level) * (1 - edge) + level * edge, dry)


def percentile_of(height, pools, count):
    """水面ごとの、標高の低いほうから3割の値"""
    order = np.lexsort((height.ravel(), pools.ravel()))
    sizes = np.bincount(pools.ravel(), minlength=count + 1)
    starts = np.concatenate([[0], np.cumsum(sizes)[:-1]])
    return height.ravel()[order[(starts + sizes * 0.3).astype(int)]][1:]


def heights(plane, place, covers):
    levels = []
    known = plateau.floors(plane, 40000) if place.get('surveyed_buildings') else None
    for k, cell in enumerate(CELLS):
        x, z = points(cell)
        trees, built, water = covers[k]
        if k == 0 and place.get('surface'):
            height = strip_buildings(surface(plane, x, z), cell, np.maximum(built, trees), water, known is not None)
        else:
            height = bare(plane, x, z, [14, 12, 10][k])
            if k < 2 and not place.get('surveyed'):
                height = strip_buildings(height, cell, np.maximum(built, trees) if k == 0 else built, water)
        if known and k < 2:
            height = settle(known, height, x, z, cell)
        levels.append(bank(height, water, cell, place['water']).astype(np.float32))
    # 外側の粗い標高へ、端に近づくほど寄せて、つなぎ目の段差をなくす
    for k in (1, 0):
        x, z = points(CELLS[k])
        half = N / 2 * CELLS[k]
        coarse = map_coordinates(levels[k + 1], [z / CELLS[k + 1] + N / 2, x / CELLS[k + 1] + N / 2], order=1)
        edge = smooth(0.86, 0.98, np.maximum(np.abs(x), np.abs(z)) / half)
        levels[k] = levels[k] * (1 - edge) + coarse * edge
    return [gaussian_filter(level, 0.8) for level in levels]


def tone(bands, built, half, size):
    """反射率を、画像の明るさに直す。陰の濃い高層街は、まわりの明るさに合わせて持ち上げる"""
    rgb = np.clip(bands[:3], 0, 1.2)
    light = rgb.mean(0)
    grain = 2 * half / size
    if grain < 60:
        around = gaussian_filter(light, 180 / grain)
        lift = np.maximum(1, 0.72 * around / np.maximum(light, 1e-3))
        rgb = rgb * (1 + (np.minimum(lift, 3) - 1) * built)
    gray = rgb.mean(0)
    rgb = np.clip(gray + (rgb - gray) * 1.35, 0, None)
    return np.clip(np.sqrt(rgb / 0.45), 0, 1)


def packed(values):
    """となりとの差だけを残して縮める"""
    down = np.diff(values, axis=0, prepend=values[:1] * 0)
    across = np.diff(down, axis=1, prepend=down[:, :1] * 0)
    raw = across.astype('<i2').tobytes()
    lanes = np.frombuffer(raw, np.uint8).reshape(-1, 2)
    return lanes[:, 0].tobytes() + lanes[:, 1].tobytes()


def deflate(data):
    engine = zlib.compressobj(9, zlib.DEFLATED, -15)
    return engine.compress(data) + engine.flush()


def shares(name, plane, half, size, file):
    """木と市街の割合を、1024 画素四方の画像にする"""
    trees, built = (sentinel.cover(plane, half, size, kind) for kind in (sentinel.TREES, sentinel.BUILT))
    image = np.stack([trees, built, trees * 0], -1)
    if size > 1024:
        image = image[::2, ::2]
    save_webp((image * 255 + 0.5).astype(np.uint8), f'{name}/{file}', quality=45)


def main(name):
    place, plane = PLACES[name], Plane(name)
    for k, (half, size) in enumerate(PICTURES):
        bands, _ = sentinel.picture(plane, half, size)
        built, water = (sentinel.cover(plane, half, size, kind) for kind in (sentinel.BUILT, sentinel.WATER))
        rgb = tone(bands, built, half, size)
        # 水面は別に描く。岸の色が水の色と混ざらないよう、水面には近くの陸の色を延ばしておく
        near = distance_transform_edt(water > 0.35, return_distances=False, return_indices=True)
        rgb = rgb[:, near[0], near[1]]
        image = np.concatenate([rgb, 1 - water[None]]).transpose(1, 2, 0)
        save_webp((image * 255 + 0.5).astype(np.uint8), f'{name}/ground{k}.webp', quality=[80, 68, 68][k], alpha_quality=70)
        if k:
            shares(name, plane, half, size, ['', 'cover.webp', 'cover-wide.webp'][k])

    # 標高の点は、写真の画素とは半画素ずれている
    covers = []
    for k, cell in enumerate(CELLS):
        half = N / 2 * cell
        fine = [sentinel.cover(plane, half * (1 + 1 / N), N + 1, kind) for kind in (sentinel.TREES, sentinel.BUILT, sentinel.WATER)]
        covers.append(np.stack([f[:N, :N] for f in fine]))
    levels = heights(plane, place, covers)
    data = deflate(b''.join(packed(np.round(level / unit).astype(np.int32)) for level, unit in zip(levels, UNITS)))
    np.save(os.path.join(CACHE, f'{name}-land.npy'), levels[0])  # city.py で使う
    path = os.path.join(OUT, name, 'land.bin')
    with open(path, 'wb') as f:
        f.write(data)
    print(f'{name}/land.bin: {len(data) / 1024:.0f} KB  標高 {levels[0].min():.1f}〜{levels[0].max():.1f} m、遠くは {levels[2].max():.0f} m まで')
    return levels


if __name__ == '__main__':
    main(sys.argv[1])
