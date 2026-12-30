"""公開データの取り寄せ。取り寄せたものは EARTH_CACHE に貯めて使い回す"""
import hashlib
import io
import os
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
CACHE = os.environ.get('EARTH_CACHE', os.path.expanduser('~/.cache/cosmoliner-earth'))
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'earth')

ELEVATION = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{}/{}/{}.png'


def fetch(url, start=None, end=None):
    """url の中身。start と end を渡すと、その範囲のバイトだけ"""
    for attempt in range(6):
        try:
            request = urllib.request.Request(url)
            if start is not None:
                request.add_header('Range', f'bytes={start}-{end}')
            with urllib.request.urlopen(request, timeout=90) as reply:
                return reply.read()
        except OSError:
            if attempt == 5:
                raise
            time.sleep(1.5 * (attempt + 1))


def cached(url):
    name = hashlib.sha1(url.encode()).hexdigest()[:16] + '-' + url.rsplit('/', 1)[-1][-60:]
    path = os.path.join(CACHE, 'web', name)
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        data = fetch(url)
        with open(path + '.part', 'wb') as f:
            f.write(data)
        os.replace(path + '.part', path)
    with open(path, 'rb') as f:
        return f.read()


def elevation(zoom, x0, y0, x1, y1):
    """標高タイル(地図のタイル番号 x0..x1-1, y0..y1-1)を1枚につなぐ。単位は m で、海底は負"""
    n = 1 << zoom

    def tile(at):
        x, y = at
        rgb = np.asarray(Image.open(io.BytesIO(cached(ELEVATION.format(zoom, x % n, y)))).convert('RGB')).astype(np.float32)
        return rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768

    places = [(x, y) for y in range(y0, y1) for x in range(x0, x1)]
    with ThreadPoolExecutor(24) as pool:
        tiles = list(pool.map(tile, places))
    width = x1 - x0
    return np.vstack([np.hstack(tiles[r:r + width]) for r in range(0, len(tiles), width)])


def mercator(lat, lon, zoom):
    """緯度と経度の、標高タイルをつないだ画像での位置(画素)"""
    size = 256 * (1 << zoom)
    y = np.arcsinh(np.tan(np.radians(lat))) / np.pi
    return (lon + 180) / 360 * size, (1 - y) / 2 * size


def save_webp(image, name, **options):
    path = os.path.join(OUT, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    Image.fromarray(image).save(path, 'WEBP', method=6, **options)
    print(f'{name}: {image.shape[1]}x{image.shape[0]} {os.path.getsize(path) / 1024:.0f} KB')
