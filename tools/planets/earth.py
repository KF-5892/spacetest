"""地球の標高と海の深さの升目を作る。惑星どうしを同じ見方で比べるために使う。

  PLANET_CACHE=<取り込んだ地図の置き場所> python earth.py <出力先>

元は Terrain Tiles(陸は SRTM・GMTED2010 など、海は ETOPO1)。ただし、次の2つの所は、別のもので置き換える。
  グリーンランドと南極  氷の表面の高さにするため、Copernicus DEM(90m間隔)を使う。Terrain Tiles の細かい段(zoom 5 から)では、氷の下の岩盤の高さになっている
  北緯85度より北        図(メルカトル図法)の外なので、同じ Terrain Tiles を緯度と経度の1度ごとに切ったものを使う
形式は rocks.heights と同じ
"""
import gzip
import io
import re
import struct
import sys
import zlib
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

import rocks
from remote import cached, fetch

WIDE, TALL = 16384, 8192  # 全球の升目。細かい地図(tiles.py)も、これを使う
TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/'
ICE = 'https://copernicus-dem-90m.s3.amazonaws.com/'
EDGE = 85.05  # メルカトル図法の図の端の緯度


def mercator(zoom=6):
    """メルカトル図法の図から、緯度と経度の升目へ。1つの升目の中で、8つの行を読んで平均する。図の外は NaN"""
    count = 2 ** zoom
    flat = np.zeros((256 * count, 256 * count), np.float32)

    def tile(at):
        x, y = at
        rgb = np.asarray(Image.open(io.BytesIO(fetch(f'{TILES}terrarium/{zoom}/{x}/{y}.png'))).convert('RGB')).astype(np.float32)
        flat[y * 256:y * 256 + 256, x * 256:x * 256 + 256] = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
    with ThreadPoolExecutor(32) as pool:
        list(pool.map(tile, [(x, y) for x in range(count) for y in range(count)]))
    lat = 90 - (np.arange(TALL * 8) + 0.5) * 180 / (TALL * 8)
    row = (1 - np.arcsinh(np.tan(np.radians(np.clip(lat, -EDGE, EDGE)))) / np.pi) / 2 * len(flat) - 0.5
    low = np.clip(np.floor(row).astype(int), 0, len(flat) - 2)
    share = np.clip(row - low, 0, 1).astype(np.float32)[:, None]
    out = np.zeros((TALL, WIDE), np.float32)
    for top in range(0, TALL, 64):
        pick = slice(top * 8, (top + 64) * 8)
        lines = flat[low[pick]] * (1 - share[pick]) + flat[low[pick] + 1] * share[pick]
        out[top:top + 64] = lines.reshape(64, 8, WIDE).mean(1)
    out[np.abs(90 - (np.arange(TALL) + 0.5) * 180 / TALL) > EDGE] = np.nan
    return out


def gather(jobs, read):
    """1度四方の升目を集めて、全球の升目に平均する。read は、南西の角の緯度と経度から、北西から並べた値を返す。戻り値は、平均と、値のあった割合"""
    total, good, count = (np.zeros((TALL, WIDE), np.float32) for _ in range(3))

    def part(job):
        value = read(*job)
        value = np.repeat(value, -(-2 * WIDE // 360 // value.shape[1]), axis=1)  # 経度の向きの点が、升目より粗いときは、同じ値を並べる
        lat, lon = (job[0] + 1 - (np.arange(value.shape[0]) + 0.5) / value.shape[0], job[1] + (np.arange(value.shape[1]) + 0.5) / value.shape[1])
        row, column = ((90 - lat) / 180 * TALL).astype(int), ((lon + 180) / 360 * WIDE).astype(int) % WIDE
        size = (row[-1] - row[0] + 1, column[-1] - column[0] + 1)
        at = ((row - row[0])[:, None] * size[1] + (column - column[0])[None, :]).ravel()
        known = np.isfinite(value).ravel()
        add = lambda weight: np.bincount(at, weight, size[0] * size[1]).reshape(size)
        return slice(row[0], row[-1] + 1), slice(column[0], column[-1] + 1), add(np.where(known, value.ravel(), 0)), add(known.astype(float)), add(np.ones(len(at)))
    with ThreadPoolExecutor(32) as pool:
        for rows, columns, value, known, all_ in pool.map(part, jobs):
            total[rows, columns] += value
            good[rows, columns] += known
            count[rows, columns] += all_
    return total / np.maximum(good, 1), good / np.maximum(count, 1)


def ice():
    """グリーンランドと南極の、氷の表面の高さ。海は「値なし」"""
    names = re.findall(r'(\S+_([NS])(\d+)_00_([EW])(\d+)_00_DEM)', fetch(ICE + 'tileList.txt').decode())
    place = {(int(a) * (1 if ns == 'N' else -1), int(b) * (1 if ew == 'E' else -1)): name for name, ns, a, ew, b in names}
    # グリーンランドの範囲には、カナダのエルズミーア島の東の端も入る。どちらの元も地面の高さなので、そのまま使う。アイスランドは除く
    jobs = [(lat, lon) for lat, lon in place if lat < -60 or 59 <= lat < 84 and -74 <= lon <= -10 and not (lat < 68 and lon >= -26)]

    def read(lat, lon):
        url = f'{ICE}{place[lat, lon]}/{place[lat, lon]}.tif'
        head = fetch(url, 0, 926)
        at, tags = struct.unpack('<I', head[4:8])[0], {}
        while at:  # 3枚目の、いちばん粗い図(緯度1度が300行)だけを使う
            count = struct.unpack('<H', head[at:at + 2])[0]
            for k in range(count):
                tag, kind, number, value = struct.unpack('<HHII', head[at + 2 + 12 * k:at + 14 + 12 * k])
                tags[tag] = value & 0xffff if kind == 3 else value
            at = struct.unpack('<I', head[at + 2 + 12 * count:at + 6 + 12 * count])[0]
        raw = np.frombuffer(zlib.decompress(fetch(url, tags[324], tags[325])), np.uint8).reshape(tags[323], 4 * tags[322])[:tags[257]]
        planes = np.cumsum(raw, axis=1, dtype=np.uint8).reshape(len(raw), 4, tags[322])
        value = np.ascontiguousarray(planes.transpose(0, 2, 1)).view('>f4')[..., 0][:, :tags[256]].astype(np.float32)
        return np.where(value == 0, np.nan, value)  # 海は、ちょうど0
    return dict(zip(('value', 'known'), gather(jobs, read)))


def arctic():
    """北緯85度より北"""
    def read(lat, lon):
        raw = gzip.decompress(fetch(f"{TILES}skadi/N{lat}/N{lat}{'E' if lon >= 0 else 'W'}{abs(lon):03d}.hgt.gz"))
        value = np.frombuffer(raw, '>i2').reshape(3601, 3601)[4:3600:8, 4:3600:8].astype(np.float32)
        return np.where(value < -12000, np.nan, value)
    return dict(zip(('value', 'known'), gather([(lat, lon) for lat in range(85, 90) for lon in range(-180, 180)], read)))


def whole():
    """全球の標高(m)"""
    def make():
        out = mercator()
        far = cached('earth-arctic', arctic)
        north = (90 - (np.arange(TALL) + 0.5) * 180 / TALL > EDGE)[:, None] & (far['known'] > 0)
        out = np.where(north, far['value'], out)
        top = cached('earth-ice', ice)
        out = np.where(top['known'] > 0.5, top['value'], out)
        print('値のない升目', int((~np.isfinite(out)).sum()), flush=True)
        return {'value': out.astype(np.float32)}
    return cached('earth-whole', make)['value']


def main(folder):
    height = whole()
    lat = 90 - (np.arange(TALL) + 0.5) * 180 / TALL
    sea = np.average((height < 0).mean(1), weights=np.cos(np.radians(lat)))
    print('標高(m)', height.min(), np.median(height), height.max(), '海の割合', round(float(sea), 3))
    rocks.heights(folder, 'earth', height)


if __name__ == '__main__':
    main(sys.argv[1])
