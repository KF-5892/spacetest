"""クレーターを数える区画(FR-87)の、平らな写真と、高さの図を作る。

  PLANET_CACHE=<取り込んだ地図の置き場所> python patches.py <出力先> [区画の名前 ...]

  <名前>.webp         写真
  <名前>-relief.webp  高さの図。標高に、北西から光を当てた影と、高さの色(低い所は青、高い所は橙)を付ける。
                      水星の標高の地図は、数えるには目が粗いので、月と火星だけ。元の標高が粗いので、1辺は1,400画素まで

どこでも面積の比が変わらない図法(ランベルト正積方位図法)で、区画の中心に接する平面へ写す。上が北。
正方形の区画の外側に、1辺の6%ずつの余白を付ける。区画の縁にかかるクレーターの、全体が見えるようにするため。
明るさは、広い範囲のむらをならして、影と日なたの差がどこでも同じくらいに見えるようにする。
"""
import json
import os
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from remote import USGS
from sites import CTX, CTX_BLACK, HRSC, MDIS_2013, SLDEM
from window import RADIUS, Sheet, degrees_at

MARGIN = 0.06
WAC = USGS + 'Lunar_LRO_LROC-WAC_Mosaic_global_100m_June2013.tif'
THEMIS = USGS + 'Mars_MO_THEMIS-IR-Day_mosaic_global_100m_v12.tif'

# 区画。元の地図、中心の緯度と東経、1辺(km)、写真の1辺の画素の数。src/sky/patches.ts と同じ値にする。
# 同じ天体でも、光の当たり方のむらが少ない地図を、区画ごとに選んである
PATCHES = {
    'change5': ('moon', WAC, (43.06, -52.0), 100, 1120),
    'apollo11': ('moon', WAC, (0.67, 23.47), 100, 1120),
    'farside': ('moon', WAC, (5.0, 160.0), 500, 1400),
    'caloris': ('mercury', MDIS_2013, (33.6, 159.1), 500, 1400),
    'tolstoj': ('mercury', MDIS_2013, (-28.0, -164.0), 500, 1400),
    'elysium': ('mars', CTX, (5.41, 177.26), 200, 2240),
    'hesperia': ('mars', THEMIS, (-28.26, 117.54), 200, 1400),
    'tyrrhena': ('mars', THEMIS, (-15.0, 82.75), 200, 1400),
}
HEIGHTS = {'moon': SLDEM, 'mars': HRSC}
MOST = 1400  # 高さの図の、1辺の画素の数の上限


def places(centre, body, side, count):
    """升目の中心の緯度と東経"""
    radius, half = RADIUS[body], side * 500 * (1 + 2 * MARGIN)
    x = -half + (np.arange(count) + 0.5) * 2 * half / count
    x, y = x[None, :].repeat(count, 0), -x[:, None].repeat(count, 1)
    far = np.hypot(x, y)
    stretch = 2 * radius * np.arcsin(far / (2 * radius)) / np.maximum(far, 1e-9)  # 正積の図の半径から、中心からの長さへ
    return *degrees_at(centre, radius, x * stretch, y * stretch), 2 * half / count


def mosaic(lat, lon, step):
    """CTX の写真をつなげた地図は、北緯30度から南緯30度までが、16枚に分かれている"""
    east = (lon + 180) % 360
    picks = np.unique((np.where(lat >= 0, 8, 16) + east // 45).astype(int))
    parts = [Sheet(CTX.format('100mpp', i)).sample(lat, lon, step) for i in picks]
    total = sum(known for _, known in parts)
    value = sum(value * known for value, known in parts) / np.maximum(total, 1e-6)
    return np.maximum(value - CTX_BLACK, 0.2), np.minimum(total, 1)


def tuned(value, known):
    """影と日なたの差を残して、広い範囲の明るさのむらをならす"""
    n = value.shape[0]
    value = np.where(known > 0.5, value, np.median(value[known > 0.5]))
    tone = np.log(np.maximum(value, 1))
    base = gaussian_filter(tone, n / 14, mode='nearest')
    tone = tone - 0.8 * base
    low, mid, high = np.percentile(tone, [0.4, 50, 99.6])
    out = np.where(tone < mid, 0.5 - 0.5 * (mid - tone) / (mid - low), 0.5 + 0.5 * (tone - mid) / (high - mid))
    return (255 * np.clip(out, 0, 1)).round().astype(np.uint8)


def relief(height, step):
    """標高に、影と色を付ける。影だけだと、広くて浅いクレーターを見落としやすい"""
    down, east = np.gradient(gaussian_filter(height, 1.2), step)
    light = sum(128 + 127 * np.clip(slope / np.percentile(np.abs(slope), 97), -1, 1) for slope in (east, down)) / 2
    rise = height - gaussian_filter(height, height.shape[0] / 8)
    rise = 0.5 + 0.5 * np.clip(rise / np.percentile(np.abs(rise), 98), -1, 1)
    color = np.stack([light * (0.55 + 0.7 * rise), light * 0.85, light * (1.25 - 0.7 * rise)], -1)
    return np.clip(color, 0, 255).round().astype(np.uint8)


if __name__ == '__main__':
    target, names = sys.argv[1], sys.argv[2:] or list(PATCHES)
    os.makedirs(target, exist_ok=True)
    for name in names:
        body, source, centre, side, count = PATCHES[name]
        lat, lon, step = places(centre, body, side, count)
        value, known = mosaic(lat, lon, step) if source is CTX else Sheet(source).sample(lat, lon, step, 3)
        pictures = {'': (Image.fromarray(tuned(value, known)), 72)}
        if body in HEIGHTS:
            lat, lon, wide = places(centre, body, side, min(count, MOST))
            height, _ = Sheet(HEIGHTS[body]).sample(lat, lon, wide, 3)
            pictures['-relief'] = (Image.fromarray(relief(height, wide)), 60)
        size = {}
        for tail, (picture, quality) in pictures.items():
            path = os.path.join(target, f'{name}{tail}.webp')
            picture.save(path, quality=quality, method=6)
            size[tail or 'photo'] = os.path.getsize(path)
        print(json.dumps(dict(name=name, metres=round(step, 1), lost=round(float(1 - known.mean()), 4), bytes=size)), flush=True)
    if not sys.argv[2:]:  # 一覧に出す、小さな見本を、横に並べた絵。並びは src/sky/patches.ts と同じ
        row = Image.new('L', (176 * len(PATCHES), 176))
        for i, name in enumerate(PATCHES):
            picture = Image.open(os.path.join(target, f'{name}.webp')).convert('L')
            edge = round(picture.width * MARGIN / (1 + 2 * MARGIN))
            row.paste(picture.crop((edge, edge, picture.width - edge, picture.width - edge)).resize((176, 176), Image.LANCZOS), (176 * i, 0))
        row.save(os.path.join(target, 'index.webp'), quality=62, method=6)
