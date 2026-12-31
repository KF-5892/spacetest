"""ハッブル宇宙望遠鏡の画像から、木星・土星・天王星・海王星の全球の地図を作る。

使うのは、外惑星を毎年写している観測計画 OPAL(Outer Planet Atmospheres Legacy)の、
ひずみを直した画像(*_drz.fits)。MAST の公開データが、AWS の stpubdata に置いてある。

  1. 惑星の縁を画像の中で探して、中心の位置を決める
  2. 明るさを、当たった日の光に対する反射の割合(I/F)に直す
  3. 縁ほど暗い分を直しながら、緯度と経度の升目へ写す(Minnaert の式)
  4. 惑星が回る間に写した画像を、正面に近いほど重くして重ねる
"""
import datetime
import re
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from astropy.io import fits
from scipy.ndimage import map_coordinates, median_filter

from orbits import AU, View, julian
from remote import fetch

ARCHIVE = 'https://stpubdata.s3.us-east-1.amazonaws.com/'


def listing(prefix):
    keys, token = [], ''
    while True:
        page = fetch(f'{ARCHIVE}?list-type=2&prefix={prefix}{token}').decode()
        keys += re.findall(r'<Key>(.*?)</Key>', page)
        more = re.search(r'<NextContinuationToken>(.*?)</NextContinuationToken>', page)
        if not more:
            return keys
        token = '&continuation-token=' + more[1].replace('+', '%2B').replace('/', '%2F').replace('=', '%3D')


def headers(key):
    """1枚目と2枚目の見出しと、画像の始まる位置"""
    text, blocks, at = fetch(ARCHIVE + key, 0, 120960), [], 0
    for _ in range(2):
        end = at
        while True:
            cards = [text[end + k:end + k + 80].decode('latin1') for k in range(0, 2880, 80)]
            end += 2880
            if any(card.startswith('END ') for card in cards):
                break
        blocks.append(fits.Header.fromstring(text[at:end].decode('latin1')))
        at = end
    return blocks[0], blocks[1], at


def exposures(program, target):
    """観測計画の中の、target を写した画像の一覧"""
    def read(key):
        first, second, at = headers(key)
        return {'key': key, 'target': first['TARGNAME'], 'filter': first['FILTER'], 'at': at, 'first': first, 'second': second,
                'when': datetime.datetime.fromisoformat(f"{first['DATE-OBS']}T{first['TIME-OBS']}") + datetime.timedelta(seconds=first['EXPTIME'] / 2)}
    keys = [key for key in listing(f'hst/public/{program}/') if key.endswith('_drz.fits')]
    with ThreadPoolExecutor(24) as pool:
        found = [shot for shot in pool.map(read, keys) if shot['target'] == target]
    return sorted(found, key=lambda shot: shot['when'])


class Shot:
    """画像1枚。空の上の位置(秒角)と、画像の中の位置を行き来する"""

    def __init__(self, info, planet, sunlight, spiky=0.18):
        first, second = info['first'], info['second']
        wide, tall = second['NAXIS1'], second['NAXIS2']
        data = np.frombuffer(fetch(ARCHIVE + info['key'], info['at'], wide * tall * 4), '>f4').reshape(tall, wide).astype(np.float32)
        data = np.nan_to_num(data)
        # 宇宙線の当たった点は、まわりより極端に明るい
        calm = median_filter(data, 5)
        spike = np.abs(data - calm) > spiky * np.maximum(calm, np.percentile(calm, 99) * 0.15)
        self.data = np.where(spike, calm, data)
        self.view = View(planet, julian(info['when']))
        self.filter, self.when = info['filter'], info['when']
        self.matrix = np.array([[second['CD1_1'], second['CD1_2']], [second['CD2_1'], second['CD2_2']]]) * 3600
        solid = abs(np.linalg.det(self.matrix)) / 206264.8 ** 2
        flux = second.get('PHOTFLAM') or first['PHOTFLAM']
        self.data *= flux / solid * np.pi / sunlight * (self.view.sun_distance / AU) ** 2
        self.centre = np.zeros(2)
        self.ring = None

    def pixels(self, east, north):
        inverse = np.linalg.inv(self.matrix)
        return self.centre[0] + inverse[0, 0] * east + inverse[0, 1] * north, self.centre[1] + inverse[1, 0] * east + inverse[1, 1] * north

    def outline(self, turn):
        """惑星の輪郭の、中心からの隔たり(秒角)。turn は、東から北へ測った角度"""
        view = self.view
        # 表面の点 r は r・A・r = 1 を満たす。輪郭では、垂直の向きが視線と直角になる
        pole = np.array([view.pole @ view.east, view.pole @ view.north])
        tilt = np.arcsin(view.pole @ view.to_earth)
        short = np.hypot(view.polar * np.cos(tilt), view.equator * np.sin(tilt))
        axis = pole / np.linalg.norm(pole)
        along = np.cos(turn) * axis[0] + np.sin(turn) * axis[1]
        return 206264.8 / view.distance / np.sqrt((1 - along ** 2) / view.equator ** 2 + along ** 2 / short ** 2)

    def locate(self, avoid=0.0):
        """縁でいちばん急に暗くなる所を、まわりの全部の向きで探し、中心を決める。avoid: 輪を避けるため、赤道の延長から除く角度(度)"""
        view = self.view
        bright = np.percentile(self.data, 99.5)
        rows, columns = np.nonzero(median_filter(self.data[::4, ::4], 3) > 0.35 * bright)
        self.centre = np.array([columns.mean(), rows.mean()]) * 4
        turn = np.radians(np.arange(0, 360, 1.5))
        pole = np.arctan2(view.pole @ view.north, view.pole @ view.east)
        away = np.abs((turn - pole + np.pi / 2) % np.pi - np.pi / 2)  # 極の向きからの角度
        sun = np.array([view.to_sun @ view.east, view.to_sun @ view.north])
        lit = np.cos(turn) * sun[0] + np.sin(turn) * sun[1] > -0.02 * np.linalg.norm(sun)  # 欠けて見える側の縁は使わない
        turn = turn[lit & (away < np.radians(90 - avoid))]
        limb = self.outline(turn)
        steps = np.linspace(-1, 1, 161)
        reach = 0.12 * limb.mean()
        for reach in (reach, reach / 2, reach / 4, reach / 4):
            out = limb[:, None] + steps * reach
            x, y = self.pixels(np.cos(turn)[:, None] * out, np.sin(turn)[:, None] * out)
            line = map_coordinates(self.data, [y, x], order=1, mode='nearest')
            slope = -np.gradient(line, axis=1)
            slope = np.apply_along_axis(lambda row: np.convolve(row, np.ones(7) / 7, 'same'), 1, slope)
            slope[:, :6] = slope[:, -6:] = 0
            best = slope.argmax(1)
            weight = np.maximum(slope - 0.5 * slope.max(1, keepdims=True), 0)
            gap = (weight * steps).sum(1) / weight.sum(1) * reach  # 実際の縁が、どれだけ外にあるか
            good = np.abs(gap - np.median(gap)) < 3 * np.median(np.abs(gap - np.median(gap))) + 0.02
            design = np.stack([np.cos(turn), np.sin(turn), np.ones_like(turn)], 1)[good]
            shift, *_ = np.linalg.lstsq(design, gap[good], rcond=None)
            self.centre = np.array(self.pixels(shift[0], shift[1]))
        self.spread = np.std(gap[good] - design @ shift)
        self.bloat = shift[2]  # 縁が、計算した大きさよりどれだけ外にあるか(秒角)
        return self

    def project(self, lat, lon):
        """緯度と東経(ラジアン)の升目での明るさと、μ0(日の高さ)、μ(こちらを向く度合い)"""
        point, normal = self.view.surface(lat, lon)
        scale = 206264.8 / self.view.distance
        x, y = self.pixels(point @ self.view.east * scale, point @ self.view.north * scale)
        facing, high = normal @ self.view.to_earth, normal @ self.view.to_sun
        seen = (facing > 0) & (high > 0)
        if self.ring:
            # 手前を横切る輪と、輪の影に入る所は使わない。輪は赤道面にあり、中心からの距離が ring の範囲にある
            for way in (self.view.to_earth, self.view.to_sun):
                steps = -(point @ self.view.pole) / (way @ self.view.pole)
                reach = np.linalg.norm(point + steps[..., None] * way, axis=-1)
                seen &= ~((steps > 0) & (reach > self.ring[0]) & (reach < self.ring[1]))
        value = np.full(facing.shape, np.nan, np.float32)
        value[seen] = map_coordinates(self.data, [y[seen], x[seen]], order=1, mode='constant')
        return value, high, facing


def fit_minnaert(samples):
    """ln(I μ) = ln(I0) + k ln(μ0 μ)。縁ほど暗い度合い k を、緯度の帯ごとに求める"""
    lat, light, high, facing = samples
    ks, bands = [], np.arange(-80, 81, 10)
    for band in bands:
        near = (np.abs(lat - band) < 8) & (high > 0.15) & (facing > 0.15) & (light > 0)
        if near.sum() < 200:
            ks.append(np.nan)
            continue
        a, b = np.log(high[near] * facing[near]), np.log(light[near] * facing[near])
        ks.append(np.polyfit(a, b, 1)[0])
    ks = np.array(ks)
    known = np.isfinite(ks)
    return bands, np.interp(bands, bands[known], np.clip(ks[known], 0.5, 1.15))


def assemble(shots, wide, tall, floor=0.18, power=6.0):
    """1つの色の画像をまとめて、1枚の地図にする。戻り値は、反射の割合と、どれだけ正面から見えたか"""
    lats = np.radians(90 - (np.arange(tall) + 0.5) * 180 / tall)
    lons = np.radians(-180 + (np.arange(wide) + 0.5) * 360 / wide)
    lat, lon = np.meshgrid(lats, lons, indexing='ij')
    views = [shot.project(lat, lon) for shot in shots]
    pick = (slice(None, None, 9), slice(None, None, 9))
    samples = [np.concatenate(parts) for parts in zip(*[
        [np.degrees(lat)[pick][ok], value[pick][ok], high[pick][ok], facing[pick][ok]]
        for value, high, facing in views for ok in [np.isfinite(value[pick])]])]
    bands, ks = fit_minnaert(samples)
    k = np.interp(np.degrees(lats), bands, ks)[:, None]
    total, weight, best = np.zeros((tall, wide)), np.zeros((tall, wide)), np.zeros((tall, wide))
    for value, high, facing in views:
        ok = np.isfinite(value) & (facing > floor) & (high > floor * 0.8)
        high, facing = np.maximum(high, 1e-3), np.maximum(facing, 1e-3)
        flat = np.where(ok, value / (high ** k * facing ** (k - 1)), 0)
        share = np.where(ok, (facing - floor * 0.98) ** power, 0)
        total += share * flat
        weight += share
        best = np.maximum(best, np.where(ok, facing, 0))
    return np.where(weight > 0, total / np.maximum(weight, 1e-30), np.nan).astype(np.float32), best.astype(np.float32), dict(zip(bands.tolist(), ks.round(3).tolist()))
