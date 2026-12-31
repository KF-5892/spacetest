"""公開されている大きな地図から、ある地点のまわりだけを取り寄せ、その地点に接する平面へ写し直す。

平面は、中心からの距離と方角が正しい図法(正距方位図法)。x は東、y は北で、単位は m。
"""
import os
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import rasterio
from pyproj import CRS, Transformer
from rasterio.enums import Resampling
from rasterio.windows import Window
from scipy.ndimage import map_coordinates

from remote import Map, cached, fetch

RADIUS = {'mercury': 2439400.0, 'venus': 6051000.0, 'moon': 1737400.0, 'mars': 3396190.0}  # 地図が使っている球の半径(m)

VSI = dict(
    GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', VSI_CACHE=True, VSI_CACHE_SIZE=200_000_000,
    CPL_VSIL_CURL_CHUNK_SIZE=262144, CPL_VSIL_CURL_CACHE_SIZE=400_000_000,
    GDAL_HTTP_MAX_RETRY=4, GDAL_HTTP_RETRY_DELAY=2, GDAL_NUM_THREADS='ALL_CPUS',
)
os.environ.setdefault('CURL_CA_BUNDLE', '/etc/ssl/certs/ca-certificates.crt')


def degrees_at(centre, radius, x, y):
    """平面の (x, y) の緯度と東経(度)"""
    lat0, lon0 = np.radians(centre)
    far = np.hypot(x, y)
    c = far / radius
    share = np.where(far > 0, np.sin(c) / np.maximum(far, 1e-9), 1 / radius)
    lat = np.arcsin(np.clip(np.cos(c) * np.sin(lat0) + y * share * np.cos(lat0), -1, 1))
    lon = lon0 + np.arctan2(x * share, np.cos(lat0) * np.cos(c) - y * share * np.sin(lat0))
    return np.degrees(lat), (np.degrees(lon) + 540) % 360 - 180


def plane_at(centre, radius, lat, lon):
    """緯度と東経(度)の地点の、平面での (x, y)"""
    (lat0, lon0), lat, lon = np.radians(centre), np.radians(lat), np.radians(lon)
    dx = np.cos(lat) * np.sin(lon - lon0)
    dy = np.cos(lat0) * np.sin(lat) - np.sin(lat0) * np.cos(lat) * np.cos(lon - lon0)
    dz = np.sin(lat0) * np.sin(lat) + np.cos(lat0) * np.cos(lat) * np.cos(lon - lon0)
    flat = np.hypot(dx, dy)
    share = radius * np.arctan2(flat, dz) / np.where(flat > 0, flat, 1)
    return dx * share, dy * share


class Sheet:
    """地図1枚。url は、圧縮のない TIFF なら行の一部だけを、そうでなければ GDAL を通して升目だけを読む"""

    def __init__(self, url, band=1):
        self.url, self.band = url, band
        with rasterio.Env(**VSI), rasterio.open('/vsicurl/' + url) as d:
            self.width, self.height, self.crs, self.back = d.width, d.height, d.crs, ~d.transform
            self.nodata, self.dtype, self.count = d.nodata, np.dtype(d.dtypes[band - 1]), d.count
            self.scale, self.offset = d.scales[band - 1], d.offsets[band - 1]
            self.size = abs(d.transform.e)  # 画素の大きさ(m か度)
            plain = d.compression is None and d.block_shapes[0] == (1, d.width)
            self.degrees = d.crs.is_geographic
            sphere = d.crs.to_dict().get('R')
        self.plain = Map(url) if plain else None
        self.metres = self.size * (np.pi / 180 * (sphere or 1) if self.degrees else 1)
        self.sphere = sphere
        self.turn = None if self.degrees else Transformer.from_crs(CRS.from_proj4(f'+proj=longlat +R={sphere} +no_defs'), CRS.from_wkt(self.crs.to_wkt()), always_xy=True)
        self.around = self.width if abs(self.width * self.size - (360 if self.degrees else 2 * np.pi * (sphere or 1))) < 3 * self.size else 0  # 東西がつながった全球の地図か

    def pixels(self, lat, lon):
        """緯度と東経の、画像の中での位置(列, 行)。画素の中心が整数"""
        x, y = (lon, lat) if self.turn is None else self.turn.transform(lon, lat)
        col = self.back.a * x + self.back.b * y + self.back.c - 0.5
        row = self.back.d * x + self.back.e * y + self.back.f - 0.5
        return np.asarray(col, np.float64), np.asarray(row, np.float64)

    def good(self, a):
        fine = np.isfinite(a)
        if self.nodata is not None and np.isfinite(self.nodata):
            fine &= np.abs(a - self.nodata) > 1e-6 * max(1.0, abs(self.nodata))
        if self.dtype == np.int16:
            fine &= a > -32753  # ISIS の特別な値(欠け、明るすぎ、暗すぎ)
        if self.dtype == np.float32:
            fine &= a > -1e30
        return fine

    def block(self, col, row, wide, tall, f):
        """左上が (col, row) の、f×f 画素ずつを平均した (tall, wide)。画像の外は欠けとする"""
        out, known = np.zeros((tall, wide), np.float32), np.zeros((tall, wide), np.float32)
        if self.plain is not None:
            return self.lines(col, row, wide, tall, f)
        c0, r0 = max(0, -(col // f)), max(0, -(row // f))
        c1, r1 = min(wide, (self.width - col) // f), min(tall, (self.height - row) // f)
        if c1 <= c0 or r1 <= r0:
            return out, known
        window = Window(col + c0 * f, row + r0 * f, (c1 - c0) * f, (r1 - r0) * f)
        rows, cols = r1 - r0, c1 - c0
        with rasterio.Env(**VSI), rasterio.open('/vsicurl/' + self.url) as d:
            if d.block_shapes[0][0] == 1 and f > 3:  # 1行ずつ圧縮してあるので、3行だけを読んで平均する
                a = d.read(self.band, window=window, out_shape=(3 * rows, cols * f), resampling=Resampling.nearest).astype(np.float32)
                fine = self.good(a)
                total = np.where(fine, a, 0).reshape(rows, 3, cols, f).sum((1, 3))
                share = fine.reshape(rows, 3, cols, f).mean((1, 3))
                a, fine = total / np.maximum(share * 3 * f, 1e-6), share > 0.4
            else:
                a = d.read(self.band, window=window, out_shape=(rows, cols), resampling=Resampling.average if f > 1 else Resampling.nearest).astype(np.float32)
                fine = self.good(a)
        out[r0:r1, c0:c1], known[r0:r1, c0:c1] = np.where(fine, a, 0), fine
        return out, known

    def lines(self, col, row, wide, tall, f, most=3, workers=32):
        """圧縮のない TIFF の、行の一部だけを読む。1行ぶんを作るのに、まん中の most 行までを平均する"""
        m = self.plain
        out, known = np.zeros((tall, wide), np.float64), np.zeros((tall, wide), np.float64)
        bands = 1 if m.apart else m.bands
        unit = bands * m.dtype.itemsize
        base = (self.band - 1) * -(-m.height // m.strip) if m.apart else 0
        pick = 0 if m.apart else self.band - 1

        def piece(line, first, count):
            at = int(m.tags[273][base + line // m.strip]) + (line % m.strip * m.width + first) * unit
            return np.frombuffer(fetch(self.url, at, count * unit), m.dtype).reshape(count, bands)[:, pick].astype(np.float64)

        def line(job):
            j, r = job
            first, count = col, wide * f
            if self.around:  # 東西がつながっているので、端をまたいで読む
                first %= self.width
                parts = [piece(r, first, min(count, self.width - first))]
                if first + count > self.width:
                    parts.append(piece(r, 0, first + count - self.width))
                a = np.concatenate(parts)
            else:
                lo, hi = max(0, first), min(self.width, first + count)
                a = np.full(count, np.nan)
                if hi > lo:
                    a[lo - first:hi - first] = piece(r, lo, hi - lo)
            fine = self.good(a)
            return j, np.where(fine, a, 0).reshape(wide, f).sum(1), fine.reshape(wide, f).sum(1)

        take = min(most, f)
        jobs = [(j, row + j * f + (f - take) // 2 + i) for j in range(tall) for i in range(take)]
        with ThreadPoolExecutor(workers) as pool:
            for j, value, fine in pool.map(line, [(j, r) for j, r in jobs if 0 <= r < self.height]):
                out[j] += value
                known[j] += fine
        return (out / np.maximum(known, 1)).astype(np.float32), (known > 0.4 * f * take).astype(np.float32)

    def sample(self, lat, lon, size, order=1):
        """緯度と東経の格子の上の値と、値のある割合。size は格子の間隔(m)"""
        f = max(1, int(size / self.metres + 0.25))
        col, row = self.pixels(lat, lon)
        if self.around:  # 端をまたぐ所で、位置が跳ばないようにする
            col = col - self.around * np.round((col - np.median(col)) / self.around)
        seen = np.isfinite(col) & np.isfinite(row)
        pad = 3 * f
        c0, r0 = int(np.floor(col[seen].min())) - pad, int(np.floor(row[seen].min())) - pad
        c1, r1 = int(np.ceil(col[seen].max())) + pad, int(np.ceil(row[seen].max())) + pad
        if not self.around:
            c0, c1 = max(c0, -pad), min(c1, self.width + pad)
        r0, r1 = max(r0, -pad), min(r1, self.height + pad)
        if c1 <= c0 or r1 <= r0:
            return np.zeros(lat.shape, np.float32), np.zeros(lat.shape, np.float32)
        c0, r0 = c0 // f * f, r0 // f * f
        wide, tall = -(-(c1 - c0) // f), -(-(r1 - r0) // f)
        if wide * tall > 1.6e8:
            raise ValueError(f'広すぎる: {wide}×{tall} {self.url}')
        value, known = self.block(c0, r0, wide, tall, f)
        at = [(row - r0 - (f - 1) / 2) / f, (col - c0 - (f - 1) / 2) / f]
        share = map_coordinates(known, at, order=1, mode='constant', cval=0)
        if order > 1:
            value = fill(value, known)
            out = map_coordinates(value, at, order=order, mode='nearest')
        else:
            out = map_coordinates(value * known, at, order=1, mode='constant', cval=0) / np.maximum(share, 1e-6)
        return (out * self.scale + self.offset).astype(np.float32), share.astype(np.float32)


def fill(value, known):
    """欠けた所を、近くの値でふさぐ(補間の振れを防ぐためのもの)"""
    if known.min() > 0:
        return value
    from scipy.ndimage import distance_transform_edt
    near = distance_transform_edt(known < 0.5, return_distances=False, return_indices=True)
    return value[tuple(near)]


def grid(centre, body, half, count):
    """中心から half (m) までの正方形を count×count に分けた、升目の中心の緯度と東経。上が北"""
    step = 2 * half / count
    x = -half + (np.arange(count) + 0.5) * step
    return degrees_at(centre, RADIUS[body], x[None, :].repeat(count, 0), -x[:, None].repeat(count, 1))


sheets = {}


def look(url, centre, body, half, count, order=1, band=1, cut=False):
    """地点のまわりを写し取る。同じものは、次からファイルを読む。
    cut なら、値のある範囲だけを切り取り、その左上の (行, 列) も返す"""
    # 月の写真は、同じ名前のファイルが、ステレオの組ごとに違う範囲で置かれている
    file = '_'.join(url.split('/')[-2:]) if url.endswith('.ortho.tif') else url.rsplit('/', 1)[-1]
    name = f'site-{body}-{centre[0]:.4f}_{centre[1]:.4f}-{half:.0f}-{count}-{order}-{band}-{file}'

    def make():
        if (url, band) not in sheets:
            sheets[url, band] = Sheet(url, band)
        value, known = sheets[url, band].sample(*grid(centre, body, half, count), 2 * half / count, order)
        rows, cols = np.flatnonzero((known > 0).any(1)), np.flatnonzero((known > 0).any(0))
        r, c = (slice(a[0], a[-1] + 1) if len(a) else slice(0, 0) for a in (rows, cols))
        return {'value': value[r, c], 'known': known[r, c], 'at': np.array([r.start, c.start])}
    got = cached(name, make)
    value, known, (r, c) = got['value'], got['known'], got.get('at', (0, 0))
    if cut or value.shape == (count, count):
        return (value, known, (r, c)) if cut else (value, known)
    whole = np.zeros((2, count, count), np.float32)
    whole[:, r:r + value.shape[0], c:c + value.shape[1]] = value, known
    return whole[0], whole[1]
