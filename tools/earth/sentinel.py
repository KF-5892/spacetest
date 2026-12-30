"""衛星写真と土地の種類。ESA WorldCover 2021(10m)から、街の平面へ写し取る

  写真       Sentinel-2 の1年ぶんを合成した、雲のない画像
  土地の種類  森・草地・市街・水面などの分類
"""
import math
import os
from concurrent.futures import ThreadPoolExecutor

os.environ.setdefault('GDAL_DISABLE_READDIR_ON_OPEN', 'EMPTY_DIR')
os.environ.setdefault('CPL_VSIL_CURL_ALLOWED_EXTENSIONS', '.tif')
os.environ.setdefault('GDAL_HTTP_MAX_RETRY', '5')

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.errors import RasterioIOError
from rasterio.windows import Window
from scipy.ndimage import distance_transform_edt, map_coordinates

URL = 'https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021/{0}/ESA_WorldCover_10m_2021_v200_{0}{1}_S2RGBNIR.tif'
SIDE = 12000  # 1度ぶんの画素の数


def _tile(lat, lon, step):
    """北西の角が (lat+1, lon) の1度四方を、step 画素おきに。陸のない所は写真がなく、0 になる"""
    ns = f"{'N' if lat >= 0 else 'S'}{abs(lat):02d}"
    ew = f"{'E' if lon >= 0 else 'W'}{abs(lon):03d}"
    n = SIDE // step
    try:
        with rasterio.open(URL.format(ns, ew)) as f:
            return f.read(out_shape=(4, n, n), resampling=Resampling.average).astype(np.float32)
    except RasterioIOError:
        return np.zeros((4, n, n), np.float32)


def _window(lat, lon, box):
    """1度四方のうち box=(西,南,東,北) に重なる所だけを、もとの細かさで"""
    ns = f"{'N' if lat >= 0 else 'S'}{abs(lat):02d}"
    ew = f"{'E' if lon >= 0 else 'W'}{abs(lon):03d}"
    w, s, e, n = box
    x0, x1 = (max(0, math.floor((w - lon) * SIDE)), min(SIDE, math.ceil((e - lon) * SIDE)))
    y0, y1 = (max(0, math.floor((lat + 1 - n) * SIDE)), min(SIDE, math.ceil((lat + 1 - s) * SIDE)))
    try:
        with rasterio.open(URL.format(ns, ew)) as f:
            data = f.read(window=Window(x0, y0, x1 - x0, y1 - y0)).astype(np.float32)
    except RasterioIOError:
        data = np.zeros((4, y1 - y0, x1 - x0), np.float32)
    return data, x0, y0


def picture(plane, half, size):
    """中心から half m の正方形を size 画素四方に。戻り値は [R,G,B,近赤外] の反射率と、写っている所の印"""
    west, south, east, north = plane.box(half * 1.02)
    grain = 2 * half / size  # 1画素の大きさ(m)
    step = 1
    while step < 16 and 9.3 * step * 2 <= grain * 1.05:
        step *= 2
    n = SIDE // step
    lat0, lat1 = math.floor(south), math.floor(north)
    lon0, lon1 = math.floor(west), math.floor(east)
    whole = np.zeros((4, (lat1 - lat0 + 1) * n, (lon1 - lon0 + 1) * n), np.float32) if step > 1 else None
    if step > 1:
        jobs = [(la, lo) for la in range(lat0, lat1 + 1) for lo in range(lon0, lon1 + 1)]
        with ThreadPoolExecutor(6) as pool:
            for (la, lo), data in zip(jobs, pool.map(lambda at: _tile(*at, step), jobs)):
                r, c = (lat1 - la) * n, (lo - lon0) * n
                whole[:, r:r + n, c:c + n] = data
        top, left = lat1 + 1, lon0
    else:
        col0, col1 = math.floor((west - lon0) * SIDE), math.ceil((east - lon0) * SIDE)
        row0, row1 = math.floor((lat1 + 1 - north) * SIDE), math.ceil((lat1 + 1 - south) * SIDE)
        whole = np.zeros((4, row1 - row0, col1 - col0), np.float32)
        for la in range(lat0, lat1 + 1):
            for lo in range(lon0, lon1 + 1):
                data, x0, y0 = _window(la, lo, (west, south, east, north))
                r, c = (lat1 - la) * SIDE + y0 - row0, (lo - lon0) * SIDE + x0 - col0
                whole[:, r:r + data.shape[1], c:c + data.shape[2]] = data
        top, left = lat1 + 1 - row0 / SIDE, lon0 + col0 / SIDE

    # 小さな欠けは、いちばん近い画素で埋める。広い欠け(沖合)は、呼び出した側で海の色にする
    seen = whole[:3].min(0) > 0
    far, (ri, ci) = distance_transform_edt(~seen, return_indices=True)
    whole = whole[:, ri, ci]
    known = (far * step < 60).astype(np.float32)

    at = (np.arange(size) + 0.5) * grain - half
    x, z = np.meshgrid(at, at)
    lon, lat = plane.globe(x, z)
    r = (top - lat) * n - 0.5
    c = (lon - left) * n - 0.5
    bands = np.stack([map_coordinates(band, [r, c], order=1, mode='nearest') for band in whole])
    return bands / 10000, map_coordinates(known, [r, c], order=1, mode='nearest')


COVER = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{0}{1}_Map.tif'
TREES, BUILT, WATER = 10, 50, 80


def cover(plane, half, size, kind):
    """土地の種類が kind である割合。中心から half m の正方形を size 画素四方に"""
    west, south, east, north = plane.box(half * 1.02)
    grain = 2 * half / size
    step = 1
    while 9.3 * step * 2 <= grain * 1.05 and step < 32:
        step *= 2
    n = SIDE // step
    lat0, lat1 = math.floor(south), math.floor(north)
    lon0, lon1 = math.floor(west), math.floor(east)
    whole = np.full(((lat1 - lat0 + 1) * n, (lon1 - lon0 + 1) * n), kind == WATER, np.float32)

    def part(at):
        lat, lon = at
        # 1枚が3度四方。沖合にはファイルがなく、海とみなす
        la, lo = lat - lat % 3, lon - lon % 3
        ns = f"{'N' if la >= 0 else 'S'}{abs(la):02d}"
        ew = f"{'E' if lo >= 0 else 'W'}{abs(lo):03d}"
        try:
            with rasterio.open(COVER.format(ns, ew)) as f:
                window = Window((lon - lo) * SIDE, (la + 2 - lat) * SIDE, SIDE, SIDE)
                read = SIDE // max(1, step // 4)  # 縮小版は間引いて作られているので、4倍細かく読んでから割合を求める
                grid = f.read(1, window=window, out_shape=(read, read))
        except RasterioIOError:
            return None
        share = (grid == kind) | ((grid == 0) & (kind == WATER))
        k = share.shape[0] // n
        return share.reshape(n, k, n, k).mean((1, 3)) if k > 1 else share

    jobs = [(la, lo) for la in range(lat0, lat1 + 1) for lo in range(lon0, lon1 + 1)]
    with ThreadPoolExecutor(6) as pool:
        for (la, lo), data in zip(jobs, pool.map(part, jobs)):
            if data is not None:
                r, c = (lat1 - la) * n, (lo - lon0) * n
                whole[r:r + n, c:c + n] = data
    at = (np.arange(size) + 0.5) * grain - half
    x, z = np.meshgrid(at, at)
    lon, lat = plane.globe(x, z)
    return map_coordinates(whole, [(lat1 + 1 - lat) * n - 0.5, (lon - lon0) * n - 0.5], order=1, mode='nearest')
