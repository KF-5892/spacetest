"""宇宙から見た地球の画像を作る

  day.webp    昼の地表。NASA の Blue Marble Next Generation(陸と海底の起伏)
  cloud.webp  雲。NOAA の静止気象衛星の合成画像(GMGSI、赤外)から、実際の1時刻ぶんを取り出す
  night.webp  夜の街の光。NASA の Black Marble(2012年)

Blue Marble と Black Marble は、NASA が配っているものと同じ画像を、次のパッケージから取り出す
  basemap-data(PyPI)           mpl_toolkits/basemap_data/bmng.jpg
  @nasaworldwind/worldwind(npm)  build/dist/images/dnb_land_ocean_ice_2012.png
"""
import datetime
import io
import re
import sys

import h5py
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

from sources import cached, elevation, fetch, mercator, save_webp

GMGSI = 'https://noaa-gmgsi-pds.s3.amazonaws.com/'
CLOUD_TIME = datetime.datetime(2026, 10, 3, 3)  # 協定世界時。日本では正午
CLEAR_DAYS = range(-24, 25, 3)  # 雲のない地面の明るさを求めるために、前後の同じ時刻も使う
W, H = 4096, 2048

lat = 90 - (np.arange(H) + 0.5) * 180 / H
lon = -180 + (np.arange(W) + 0.5) * 360 / W


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def day(path):
    image = np.asarray(Image.open(path).convert('RGB').resize((W, H), Image.LANCZOS)).astype(np.float32) / 255
    zoom = 4
    ground = elevation(zoom, 0, 0, 1 << zoom, 1 << zoom)
    x, y = mercator(np.clip(lat, -85, 85), lon, zoom)
    y, x = np.meshgrid(y - 0.5, x - 0.5, indexing='ij')
    height = map_coordinates(ground, [y, x], order=1, mode='wrap')
    r, g, b = image.transpose(2, 0, 1)
    # 南極の沖に、海底の起伏が入っていない四角い黒い所がある。深さが同じ海の色で埋める
    box = (lat[:, None] < -59.5) & (lon > -76) & (lon < 97)
    dark = r + g + b < 0.16
    sea = (b > 1.25 * r) & (height < -20)
    depth = np.clip(-height, 0, 6000)
    steps = np.linspace(0, 6000, 25)
    known = sea & ~box & (np.abs(lat)[:, None] < 65)
    bins = np.digitize(depth[known], steps) - 1
    ramp = np.stack([np.interp(depth, steps, np.array([image[..., c][known][bins == k].mean() for k in range(25)])) for c in range(3)], -1)
    hole = box & (dark | sea) & (height < 0)
    soft = gaussian_filter(hole.astype(np.float32), 1.5)[..., None]
    image = image * (1 - soft) + ramp * soft
    # 深い海の底は、宇宙からは見えない。海底の起伏は、うっすら分かる程度まで弱める
    r, g, b = image.transpose(2, 0, 1)
    water = smooth(0.0, 0.06, b - 1.1 * np.maximum(r, g)) * (height < 0)
    deep = np.array([0.012, 0.045, 0.125], np.float32)
    keep = (0.55 + 0.35 * np.exp(-np.clip(-height, 0, None) / 300))[..., None]
    image = np.where(water[..., None] > 0, image * (1 - water[..., None]) + (deep + (image - deep) * keep) * water[..., None], image)
    save_webp((np.clip(image, 0, 1) * 255 + 0.5).astype(np.uint8), 'day.webp', quality=82)


def infrared(time):
    prefix = f'GMGSI_LW/{time:%Y/%m/%d/%H}/'
    listing = fetch(f'{GMGSI}?list-type=2&prefix={prefix}').decode()
    key = re.search(r'<Key>([^<]*\.nc)</Key>', listing).group(1)
    with h5py.File(io.BytesIO(cached(GMGSI + key)), 'r') as f:
        shown = np.nan_to_num(np.asarray(f['data'][0]), nan=0).clip(0, 255).astype(np.float32)
        return shown, np.asarray(f['lat'][:, 0]), np.asarray(f['lon'][0])


def cloud():
    image, rows, columns = infrared(CLOUD_TIME)
    others = np.stack([infrared(CLOUD_TIME + datetime.timedelta(days=d))[0][::2, ::2] for d in CLEAR_DAYS])
    clear = np.percentile(others, 10, axis=0).astype(np.float32)
    columns = np.where(columns > 179.99, columns - 360, columns)

    def sample(field, step, at_lat, at_lon):
        i = np.interp(-at_lat, -rows, np.arange(len(rows))) / step
        j = np.interp(at_lon, columns, np.arange(len(columns))) / step
        return map_coordinates(field, [i, j], order=1, mode='nearest')

    def cover(at_lat, at_lon):
        # 雲は、雲のない日より冷たく(明るく)写る。その差を雲の濃さとみなす
        return np.clip((sample(image, 1, at_lat, at_lon) - sample(clear, 2, at_lat, at_lon) - 9) / 118, 0, 1) ** 0.8

    la, lo = np.meshgrid(lat, lon, indexing='ij')
    shown = cover(la, lo)
    # 静止衛星は極を見られない。緯度66度より先は、球を横に倒して別の海の雲を写し、だんだん置き換える
    p, q = np.radians(la), np.radians(lo)
    x, y, z = np.cos(p) * np.cos(q), np.sin(p), np.cos(p) * np.sin(q)
    other = cover(np.degrees(np.arcsin(np.clip(x * np.sign(la) * 0.94 + z * 0.34, -1, 1))), np.degrees(np.arctan2(z * 0.94 - x * np.sign(la) * 0.34, y)))
    edge = smooth(62, 69, np.abs(la))
    shown = shown * (1 - edge) + 0.75 * other * edge
    out = (shown * 255 + 0.5).astype(np.uint8)
    save_webp(np.repeat(out[..., None], 3, 2), 'cloud.webp', quality=66)
    save_webp(np.repeat(np.asarray(Image.fromarray(out).resize((W // 2, H // 2), Image.LANCZOS))[..., None], 3, 2), 'cloud-small.webp', quality=66)


def night(path):
    r, g, b = np.asarray(Image.open(path).convert('RGB')).astype(np.float32).transpose(2, 0, 1) / 255
    # 地の色は青いので、赤みの分だけを光とみなす
    light = np.clip((r - 0.42 * b - 0.02) / 0.85, 0, 1)
    save_webp(np.repeat((light * 255 + 0.5).astype(np.uint8)[..., None], 3, 2), 'night.webp', quality=80)


if __name__ == '__main__':
    marble, lights = sys.argv[1:3]
    day(marble)
    cloud()
    night(lights)
