"""水星・金星・月・火星の、宇宙から見た地図・起伏・標高を作る。

  PLANET_CACHE=<取り込んだ地図の置き場所> python rocks.py <出力先> [mercury venus moon mars]

元の地図は、USGS が公開している探査機の全球の地図(remote.USGS)。
  水星  MESSENGER の3色の地図(MD3)と標高
  金星  マゼランのレーダーの地図と標高。雲の色は、地上から測った円盤全体の色
  月    クレメンタインの多色の地図(415nm と 750nm)と、LRO の標高
  火星  バイキングの色の地図、MGS の TES の反射の割合と MOLA の標高。色は、ハッブルの画像で測った関係で決める
"""
import sys
import zlib

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter1d

import eye
from remote import USGS, VENUS_BASE, Map, cached

WIDE, TALL = 4096, 2048
LEVEL = 0.5  # 画像に入れるときの、平均の明るさ(いちばん明るい原色、線形)
LAT = 90 - (np.arange(TALL) + 0.5) * 180 / TALL
LON = -180 + (np.arange(WIDE) + 0.5) * 360 / WIDE
AREA = np.cos(np.radians(LAT))[:, None]

SOURCES = {
    'mercury-color': ('Mercury_MESSENGER_MDIS_Basemap_MD3Color_Mosaic_Global_665m.tif', 4, None),
    'mercury-dem': ('Mercury_Messenger_USGS_DEM_Global_665m_v2.tif', 4, None),
    'venus-radar': ('Venus_Magellan_C3-MDIR_Global_Mosaic_2025m.tif', 4, None),
    'venus-dem': ('Venus_Magellan_Topography_Global_4641m_v02.tif', 4, None),
    'moon-clementine': ('Lunar_Clementine_UVVIS_WarpMosaic_5Bands_200m.tif', 2, 2),  # 415nm と 750nm だけ読む
    'moon-dem': ('Lunar_LRO_LOLA_Global_LDEM_118m_Mar2014.tif', 4, None),
    'mars-color': ('Mars_Viking_ClrMosaic_global_925m.tif', 4, None),
    'mars-albedo': ('Mars_MGS_TES_Albedo_mosaic_global_7410m.tif', 4, None),
    'mars-dem': ('Mars_MGS_MOLA_DEM_mosaic_global_463m.tif', 4, None),
}
RADIUS = {'mercury': 2439.4, 'venus': 6051.8, 'moon': 1737.4, 'mars': 3389.5}  # km
STEEP = {'mercury': 0.5, 'venus': 0.25, 'moon': 0.7, 'mars': 0.4}  # 起伏の画像に入れる、いちばん急な勾配


def load(name):
    def make():
        file, most, bands = SOURCES[name]
        source = Map(USGS + file)
        source.bands = bands or source.bands
        return dict(zip(('value', 'known'), source.shrink(WIDE, TALL, most)))
    data = cached(name, make)
    return data['value'], data['known']


def soften(a, degrees, sphere=True):
    """球の上でおよそ同じ広さになるようにならす。東西の端はつながっている"""
    a = np.asarray(a, np.float32)
    sigma = degrees * TALL / 180
    waves = np.fft.rfftfreq(WIDE)
    spread = sigma / np.maximum(AREA, sigma / WIDE * 2) if sphere else np.full((TALL, 1), sigma)
    along = np.fft.irfft(np.fft.rfft(a, axis=1) * np.exp(-2 * (np.pi * waves[None, :] * spread) ** 2), WIDE, axis=1)
    return gaussian_filter1d(along, sigma, axis=0, mode='nearest').astype(np.float32)


def patch(a, known):
    """欠けた所を、まわりから補う。近くに値があるほど、近くの値を使う"""
    good = (known > 0.6).astype(np.float32)
    out, left = np.where(good > 0, a, 0).astype(np.float32), 1 - good
    for degrees in (0.25, 0.6, 1.5, 4, 10, 25):
        if left.max() < 1e-3:
            break
        weight = soften(good, degrees)
        near = soften(np.where(good > 0, a, 0), degrees) / np.maximum(weight, 1e-6)
        share = np.clip(weight * 4, 0, 1) * left
        out += near * share
        left = left - share
    return out + left * float((a * good).sum() / good.sum())


def calm(a, start, end):
    """極に近い所は、写真に写り込んだ影を落とす。緯度 start から end にかけて、ならした値へ移す"""
    share = np.clip((np.abs(LAT) - start) / (end - start), 0, 1)[:, None]
    share = share * share * (3 - 2 * share)
    return a * (1 - share) + soften(a, 2.5) * share


def mean(a):
    return float((a * AREA).sum() / (AREA.sum() * a.shape[1]))


def balance(rgb, goal):
    """平均の色を goal の色合いに合わせ、いちばん明るい色の平均を1にする"""
    now = np.array([mean(rgb[..., i]) for i in range(3)])
    return rgb * (goal / now / goal.max()).astype(np.float32)


def moon():
    value, known = load('moon-clementine')
    value = value * 0.000137 - 0.00103
    good = known.min(2) * (value.min(2) > 0.02)
    blue, red = (patch(value[..., i], good) for i in range(2))
    # 色合い(2色の比)は、極の近くほど影の影響を受けやすい
    ratio = blue / red
    far = np.clip((np.abs(LAT) - 58) / 14, 0, 1)[:, None]
    ratio = ratio * (1 - far) + np.float32(np.median(ratio[np.abs(LAT) < 55])) * far
    red = calm(red, 62, 80)
    bands = [red * ratio, red]
    rgb = np.stack(bands, -1) @ eye.matrix((415, 750)).T.astype(np.float32)
    return {'': balance(rgb, np.array([mean(rgb[..., i]) for i in range(3)]))}


def mercury():
    value, known = load('mercury-color')
    good = known.min(2) * (value.max(2) > 12)
    raw = np.stack([patch(value[..., i], good) for i in range(3)], -1)
    flat = np.stack([calm(raw[..., i], 66, 82) for i in range(3)], -1)
    # 元の画像は、違いを大きく引き伸ばしてある。見た目の色では、明暗を実際の幅へ戻し、色合いの差は小さくする
    light = flat[..., 1] / mean(flat[..., 1])
    tint = flat / np.maximum(flat.mean(2, keepdims=True), 1) / np.array([mean(flat[..., i]) for i in range(3)]) * mean(flat.mean(2))
    natural = (np.maximum(light, 0.02) ** 0.55)[..., None] * np.clip(tint, 0.5, 2) ** 0.12
    return {'': balance(natural, eye.disc('mercury')), '-strong': flat / mean(flat.mean(2)) * 0.36 / LEVEL}


def venus():
    value, known = load('venus-radar')
    radar = patch(value[..., 0], known[..., 0] * (value[..., 0] > 3))
    return {'-radar': np.repeat(((radar / mean(radar)) ** 2.2 * 0.24 / LEVEL)[..., None], 3, 2)}


def mars():
    viking, known = load('mars-color')
    viking = np.stack([patch(viking[..., i], known.min(2)) for i in range(3)], -1)
    tes, seen = load('mars-albedo')
    tes = tes[..., 0]
    # バイキングの細かい模様を、TES の反射の割合に合わせる
    sound = (tes < 0.318) & (tes > 0.062)
    pick = (slice(None, None, 5), slice(None, None, 5))
    middle = sound & (np.abs(LAT)[:, None] < 50)
    design = np.concatenate([viking / 255, np.ones((TALL, WIDE, 1), np.float32)], 2)
    weights, *_ = np.linalg.lstsq(design[pick][middle[pick]], tes[pick][middle[pick]], rcond=None)
    fine = design @ weights.astype(np.float32)
    near = (sound & (np.abs(LAT)[:, None] < 60)).astype(np.float32)
    shift = patch(soften((tes - fine) * near, 1.2) / np.maximum(soften(near, 1.2), 1e-3), soften(near, 1.2))
    light = np.clip(fine + soften(shift, 1.0), 0.06, 0.34)
    # 氷は青い光もよく返す
    ice = np.clip((viking[..., 2] / np.maximum(viking[..., 0], 1) - 0.62) / 0.2, 0, 1) * np.clip((viking[..., 0] - 120) / 60, 0, 1) * (np.abs(LAT)[:, None] > 55)
    # 反射の割合 A と、410・502・677nm での見え方の関係。ハッブルの2024年12月の画像から求めた(hubble_mars.py)
    ground = np.stack([0.050 + 0.001 * light, 0.072 + 0.100 * light, 0.082 + 0.879 * light], -1)
    snow = np.array([0.24, 0.36, 0.50], np.float32)
    seen = ground * (1 - ice[..., None]) + snow * ice[..., None]
    rgb = seen.astype(np.float32) @ eye.matrix((411, 501, 677)).T.astype(np.float32)
    plain = ground.astype(np.float32) @ eye.matrix((411, 501, 677)).T.astype(np.float32)
    now, goal = np.array([mean(plain[..., i]) for i in range(3)]), eye.disc('mars')
    print('火星 画像から求めた色', (now / now[1]).round(3), '測光の色', (goal / goal[1]).round(3))
    hue = np.sqrt(now / now[1] * goal / goal[1]) / (now / now[1])
    return {'': (rgb * hue / (now * hue).max()).astype(np.float32)}


def terrain(name):
    """標高(m)と、東と北への勾配"""
    value, known = load(name + '-dem')
    height = value[..., 0] * (0.5 if name in ('moon', 'mercury') else 1) - (VENUS_BASE if name == 'venus' else 0)
    height = patch(height, known[..., 0] * (np.abs(height) < 30000))
    if name == 'mercury':
        height = np.roll(height, WIDE // 2, axis=1)  # この地図だけ、左の端が経度0度(ほかは西経180度)
    step = np.pi / TALL * RADIUS[name] * 1000
    east = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / (2 * step * np.maximum(AREA, 0.02))
    north = -np.gradient(height, axis=0) / step
    # 極のすぐそばは、経度の向きの刻みが細かすぎて雑音になる
    return height, soften(east, 0.02), north


def save(folder, name, picture, quality):
    """大きい画面用(4096×2048)と、スマホ用(2048×1024)"""
    image = Image.fromarray(picture)
    image.save(f'{folder}/{name}.webp', quality=quality, method=6)
    image.resize((WIDE // 2, TALL // 2), Image.BOX).save(f'{folder}/{name}-small.webp', quality=quality, method=6)


def relief(folder, name, height, east, north):
    """勾配の画像は、上半分が東、下半分が北への勾配。なだらかな所ほど細かく表せるよう、平方根で入れる"""
    def pack(slope):
        t = np.clip(slope / STEEP[name], -1, 1)
        return ((np.sign(t) * np.sqrt(np.abs(t)) * 127) + 128).round().astype(np.uint8)
    for tag, step in (('', 1), ('-small', 2)):
        shrink = lambda a: a.reshape(TALL // step, step, WIDE // step, step).mean((1, 3))
        Image.fromarray(np.vstack([pack(shrink(east)), pack(shrink(north))])).save(f'{folder}/{name}-slope{tag}.webp', quality=42, method=6)


def heights(folder, name, height, wide=1080, tall=540, step=20):
    """標高の升目(step m 刻みの整数)。左の升との差を、下の桁と上の桁に分けて並べ、deflate で縮める"""
    grid = np.round(np.array(Image.fromarray(height).resize((wide, tall), Image.BOX)) / step).astype(np.int32)
    change = np.diff(grid, axis=1, prepend=0)
    change[1:, 0] = np.diff(grid[:, 0])
    change = change.astype(np.int16).astype(np.uint16)
    raw = np.concatenate([(change & 255).astype(np.uint8).ravel(), (change >> 8).astype(np.uint8).ravel()]).tobytes()
    squeeze = zlib.compressobj(9, zlib.DEFLATED, -15)
    with open(f'{folder}/{name}-height.bin', 'wb') as out:
        out.write(squeeze.compress(raw) + squeeze.flush())


if __name__ == '__main__':
    folder = sys.argv[1]
    for planet in sys.argv[2:] or ('mercury', 'venus', 'moon', 'mars'):
        for tag, linear in globals()[planet]().items():
            save(folder, planet + tag, (eye.encode(linear * LEVEL) * 255).round().astype(np.uint8), 88 if planet == 'mars' or tag == '-radar' else 80)
        height, east, north = terrain(planet)
        print(planet, '標高(m)', [round(float(x)) for x in (height.min(), np.median(height), height.max())], '勾配の99.9%', round(float(np.percentile(np.abs(east), 99.9)), 3), flush=True)
        relief(folder, planet, height, east, north)
        heights(folder, planet, height)
