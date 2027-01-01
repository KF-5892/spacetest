"""降りる場所の写真と標高(public/planets/sites)が、同じ所を指しているか、知られている高さと合うかを確かめる。

  python check_sites.py ../../public/planets/sites [場所の名前 ...]

1. 標高から計算した陰影と写真を、ずらしながら重ねて、いちばん合うずらし方を、2つのずれとする。
   相関が小さい所は、起伏が小さすぎるか、模様が多すぎて、測れていない。金星の写真は電波で写したもので、陰影ではないので、比べない
2. 月と水星では、site.json の日ざしの高さが、方位から求めた高さと合うかを見る。太陽はいつも赤道のほぼ真上にあり(月で1.5°、
   水星で0.1°以内)、方位と高さは cos(方位) = −tan(緯度)·tan(高さ) で結ばれている。極の近くでは、この式は使えない
3. 名のある地点の標高と、山のいちばん高い所、クレーターの縁と底の高さの差を読む。解説カード(src/sitecards.ts)に「この地図」と書いた値のもと
"""
import json
import os
import sys
import zlib

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

from window import RADIUS, plane_at

INSIDE = 0.985  # この割合より外は、1つ外側の正方形を読む(src/world/site/relief.ts の EDGE)
TURN = np.arange(0, 2 * np.pi, np.pi / 36)
POINTS = {
    'jezero': [('パーシビアランスの着陸地点', 18.4447, 77.4508)],
    'gale': [('キュリオシティの着陸地点', -4.5895, 137.4417)],
    'coprates': [('谷底', -12.9732, -62.7093), ('コプラテス連山', -13.4391, -63.33)],
    'olympus': [('火星でいちばん高い所', 17.3518, -133.4358)],
    'apollo17': [('着陸船', 20.19096, 30.7717)],
    'hadley': [('着陸船', 26.13239, 3.6333)],
    'tycho': [('中央丘', -43.3421, -11.3551), ('床', -42.93, -10.93)],
    'shackleton': [('南極点', -90, 0)],
    'caloris': [('縁より高い床', 39.9, 155.1)],
    'rachmaninoff': [('水星でいちばん低い所', 27.6113, 57.0333)],
    'maxwell': [('金星でいちばん高い所', 64.7284, 0.7597)],
    'maat': [('頂上', 0.6142, -165.471)],
}
TOPS = {  # 最後の数は、いちばん高い所を探す範囲(km)
    'jezero': [('ジェゼロ山', 18.17, 78.225, 8)], 'gale': [('シャープ山', -5.0834, 137.8453, 20)],
    'apollo17': [('南の山塊', 19.9087, 30.3545, 8), ('北の山塊', 20.5364, 30.7186, 8)],
    'hadley': [('ハドレー山', 26.69, 4.12, 17), ('ハドレー・デルタ山', 25.723, 3.7065, 12)],
}
CRATERS = {  # 最後の数は直径(km)
    'olympus': [('パンボチェ', 17.28, -133.4, 10.4), ('カルゾク', 18.4, -131.74, 15.6)],
    'tycho': [('ティコ', -43.3, -11.22, 85)], 'shackleton': [('シャクルトン', -89.67, 129.78, 21)],
    'caloris': [('アポロドロス', 30.54, 163.28, 41), ('アジェ', 25.57, 166.38, 100)],
    'rachmaninoff': [('Nathair の火口', 35.88, 64.01, 40)], 'enterprise': [('カーシュ', -35.49, 78.85, 58)],
}


class Site:
    def __init__(self, folder):
        with open(f'{folder}/site.json') as f:
            self.info = json.load(f)
        with open(f'{folder}/height.bin', 'rb') as f:
            data = np.frombuffer(zlib.decompress(f.read(), -15), np.uint8)
        self.folder, self.levels = folder, []
        for level in self.info['levels']:  # sites.py の詰め方の逆
            count = level['points']
            low, high, data = data[:count ** 2], data[count ** 2:2 * count ** 2], data[2 * count ** 2:]
            code = (low.astype(np.uint32) | high.astype(np.uint32) << 8).reshape(count, count)
            step = (code >> 1).astype(np.int64) ^ -(code & 1).astype(np.int64)
            value = np.cumsum(np.cumsum(step, axis=1), axis=0) & 0xffff
            self.levels.append((1000 * level['half'], level['base'] + value * level['unit']))

    def at(self, lat, lon):
        return plane_at(self.info['centre'], RADIUS[self.info['body']], lat, lon)

    def height(self, x, y):
        """平面の (x, y) の標高。1つの組は、その全体が入る、いちばん細かい正方形から読む"""
        half, value = next((level for level in reversed(self.levels) if max(np.abs(x).max(), np.abs(y).max()) < INSIDE * level[0]), self.levels[0])
        cell = 2 * half / len(value)
        return map_coordinates(value, [(half - np.atleast_1d(y)) / cell - 0.5, (np.atleast_1d(x) + half) / cell - 0.5], order=1)

    def top(self, lat, lon, reach):
        x, y = self.at(lat, lon)
        side = np.linspace(-1000 * reach, 1000 * reach, 401)
        east, north = (a.ravel() for a in np.meshgrid(side, side))
        inside = np.hypot(east, north) < 1000 * reach
        return self.height(x + east[inside], y + north[inside]).max()

    def rim_and_floor(self, lat, lon, size):
        """中心から同じ距離をひと回りした平均が、いちばん高い所(縁)と、その内側でいちばん低い所(底)"""
        x, y = self.at(lat, lon)
        ring = [self.height(x + 500 * size * share * np.cos(TURN), y + 500 * size * share * np.sin(TURN)).mean() for share in np.arange(0, 1.41, 0.05)]
        rim = 14 + int(np.argmax(ring[14:]))
        return ring[rim], min(ring[:rim])

    def shift(self, i):
        """写真が、標高からどれだけずれているか(東へ, 南へ。m)と、そのときの相関"""
        half, value = self.levels[i]
        count, cell = len(value), 2 * half / len(value)
        azimuth = np.radians(self.info['sun'][0])
        south, east = np.gradient(value.astype(np.float64), cell)
        shade = south * np.cos(azimuth) - east * np.sin(azimuth)
        photo = np.asarray(Image.open(f'{self.folder}/{i}.webp').convert('L').resize((count, count), Image.BOX), np.float64) ** 2.2
        window = np.outer(np.hanning(count), np.hanning(count))

        def ready(image):  # 升目の1〜8倍の大きさの模様だけを比べる
            image = gaussian_filter(image, 1) - gaussian_filter(image, 8)
            image = np.clip(image, *np.percentile(image, [1, 99]))
            image = (image - image.mean()) * window
            return image / np.sqrt((image ** 2).sum())

        match = np.fft.fftshift(np.fft.irfft2(np.fft.rfft2(ready(photo)) * np.conj(np.fft.rfft2(ready(shade))), shade.shape))
        middle, reach = count // 2, 40
        match = match[middle - reach:middle + reach + 1, middle - reach:middle + reach + 1]
        down, right = np.unravel_index(np.argmax(match), match.shape)
        return cell, (right - reach) * cell, (down - reach) * cell, match[down, right]


def height_from(lat, azimuth):
    """太陽が赤道の真上にあるとき、この緯度で、この方位に見える高さ(度)"""
    return np.degrees(np.arctan(-np.cos(np.radians(azimuth)) / np.tan(np.radians(lat))))


if __name__ == '__main__':
    root, names = sys.argv[1], sys.argv[2:]
    for name in names or sorted(os.listdir(root)):
        site = Site(f'{root}/{name}')
        print(f'== {name}')
        azimuth, height = site.info['sun']
        if site.info['body'] in ('moon', 'mercury') and abs(site.info['centre'][0]) < 80:
            print(f'  日ざし: 方位 {azimuth}°、高さ {height}°(方位から求めた高さ {height_from(site.info["centre"][0], azimuth):.0f}°)')
        for label, lat, lon in POINTS.get(name, []):
            print(f'  {label}: {site.height(*site.at(lat, lon))[0]:.0f} m')
        for label, *where in TOPS.get(name, []):
            print(f'  {label}のいちばん高い所: {site.top(*where):.0f} m')
        for label, *where in CRATERS.get(name, []):
            rim, floor = site.rim_and_floor(*where)
            print(f'  {label}: 縁の平均 {rim:.0f} m、底 {floor:.0f} m、差 {rim - floor:.0f} m')
        if site.info['body'] != 'venus':
            for i in range(len(site.levels)):
                print('  間隔 {:6.1f} m: 写真は標高より、東へ {:5.0f} m、南へ {:5.0f} m(相関 {:.2f})'.format(*site.shift(i)))
