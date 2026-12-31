"""土星の輪の、半径ごとの明るさと色を、ハッブルの画像(2018年6月、輪が26度開いて見えたとき)から測る。

  python rings.py <出力先>

輪の両端(本体から最も離れて見える所)の近くだけを使い、半径100km ごとに平均する。
すき間の濃さ(光学的厚さ)は画像からは決まらないので、環ごとの代表の値(DEPTH)を使い、明るさの凹凸で細かい濃淡を付ける。
"""
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter1d, map_coordinates, median_filter

import eye
import hubble

INNER, OUTER, STEP = 74000, 141000, 100  # km
# 環の範囲(km)と、真上から見た光学的厚さの代表の値。C環・B環・カッシーニのすき間・A環(内と外)・エンケの空隙・F環。
# カッシーニ探査機が、輪の向こうの星や太陽の光の弱まり方から測った値による。C環とカッシーニのすき間は約0.1、B環は1以上、A環は約0.5
# (Fujiwara ほか 2017, arXiv:1612.01782 が引く Colwell ほか 2009・2010。A環は arXiv:2311.17344 も)。
# B環の中ほどには5.5を超える所もある(Nicholson ほか, arXiv:1907.06980)。どれも光をほとんど通さないので、3 で止めている
DEPTH = [(74658, 91980, 0.10), (91980, 99000, 1.0), (99000, 104500, 1.8), (104500, 117570, 3.0), (117570, 122050, 0.10),
         (122050, 133423, 0.60), (133423, 133745, 0.0), (133745, 136505, 0.50), (136505, 136540, 0.0), (136540, 136770, 0.5), (140100, 140300, 0.08)]


def plane(view):
    """赤道面の中で、視線と直角な向き(輪の両端)と、奥行きの向き"""
    side = np.cross(view.pole, view.to_earth)
    side /= np.linalg.norm(side)
    return side, np.cross(side, view.pole)


def spots(shot, radius, turn):
    """輪の上の、半径 radius(km)、両端の片方から測った角度 turn の点の、画像の中の位置"""
    side, ahead = plane(shot.view)
    spot = radius[..., None] * (np.cos(turn)[..., None] * side + np.sin(turn)[..., None] * ahead)
    scale = 206264.8 / shot.view.distance
    return shot.pixels(spot @ shot.view.east * scale, spot @ shot.view.north * scale)


def settle(shot, edge=136775):
    """本体の縁は輪に隠れるので、A環の外側の縁(半径136,775km)がそろうように、中心を決める"""
    view = shot.view
    rows, columns = np.nonzero(median_filter(shot.data[::4, ::4], 3) > 0.2 * np.percentile(shot.data, 99.5))
    shot.centre = np.array([columns.min() + columns.max(), rows.min() + rows.max()]) * 2.0
    turn = np.radians(np.arange(0, 360, 1.0))
    side, ahead = plane(view)
    sky = np.array([[side @ view.east, ahead @ view.east], [side @ view.north, ahead @ view.north]]) * 206264.8 / view.distance
    back = np.linalg.inv(sky)
    steps = np.linspace(-1, 1, 161)
    for reach in (6000, 3000, 1500, 1500, 1000):
        x, y = spots(shot, edge + steps[None, :] * reach + 0 * turn[:, None], np.repeat(turn[:, None], 161, 1))
        slope = -np.gradient(gaussian_filter1d(map_coordinates(shot.data, [y, x], order=1), 4, axis=1), axis=1)
        weight = np.maximum(slope - 0.5 * slope.max(1, keepdims=True), 0)
        gap = (weight * steps).sum(1) / np.maximum(weight.sum(1), 1e-9) * reach
        good = np.abs(gap - np.median(gap)) < 2.5 * np.median(np.abs(gap - np.median(gap))) + 30
        design = np.stack([np.cos(turn), np.sin(turn)], 1) @ back
        shift, *_ = np.linalg.lstsq(np.column_stack([design, np.ones_like(turn)])[good], gap[good], rcond=None)
        shot.centre = np.array(shot.pixels(shift[0], shift[1]))
    shot.spread = float(np.std(gap[good] - np.column_stack([design, np.ones_like(turn)])[good] @ shift))
    return shot


def main(folder):
    shots = hubble.exposures('idg2', 'SATURN-MAPS')
    radius = np.arange(INNER + STEP / 2, OUTER, STEP)
    seen, waves = [], []
    for band in ('F395N', 'F467M', 'F502N', 'F631N', 'F763M'):
        picked = [shot for shot in shots if shot['filter'] == band][:4]
        centre = picked[0]['first'].get('PHOTPLAM') or picked[0]['second']['PHOTPLAM']
        width = picked[0]['first'].get('PHOTBW') or picked[0]['second']['PHOTBW']
        light = eye.sunlight(centre / 10, width / 10 * 2.355)
        with ThreadPoolExecutor(4) as pool:
            loaded = list(pool.map(lambda info: settle(hubble.Shot(info, 'saturn', light, 0.5)), picked))
        lines = []
        for shot in loaded:
            for end in (0, np.pi):
                for turn in np.radians(np.arange(-14, 15, 1)):
                    x, y = spots(shot, radius, np.full_like(radius, end + turn))
                    lines.append(map_coordinates(shot.data, [y, x], order=1))
        seen.append(np.median(lines, 0))
        waves.append(centre / 10)
        tilt = np.degrees(np.arcsin(loaded[0].view.pole @ loaded[0].view.to_earth))
        print(f'{band} {len(loaded)}枚 {picked[0]["when"]:%Y-%m-%d} 傾き{tilt:.1f}度 縁のばらつき{max(shot.spread for shot in loaded):.0f}km B環{seen[-1][(radius > 105000) & (radius < 116000)].mean():.3f} A環{seen[-1][(radius > 124000) & (radius < 132000)].mean():.3f} C環{seen[-1][(radius > 78000) & (radius < 90000)].mean():.3f}', flush=True)
    rgb = np.clip(np.stack(seen, -1) @ eye.matrix(waves).T, 0, None)
    depth = np.zeros_like(radius)
    bright = rgb[:, 1]
    for low, high, value in DEPTH:
        inside = (radius > low) & (radius < high)
        if inside.sum() > 12:
            depth[inside] = value * np.clip(bright[inside] / np.median(bright[inside]), 0.3, 2.0)
        else:
            depth[inside] = value
    np.savetxt(f'{folder}/saturn-rings.csv', np.column_stack([radius, rgb, depth]), fmt='%.0f,%.4f,%.4f,%.4f,%.3f', header='半径km,赤,緑,青,光学的厚さ', comments='')
    # 画像: 上の行が色(明るい所を0.8に)、下の行が光をさえぎる割合 1-exp(-厚さ)
    colour = (eye.encode(rgb / np.percentile(rgb.max(1), 99) * 0.8) * 255).round().astype(np.uint8)
    block = np.repeat(((1 - np.exp(-depth)) * 255).round().astype(np.uint8)[:, None], 3, 1)
    Image.fromarray(np.stack([colour, block])).save(f'{folder}/saturn-rings.png', optimize=True)


if __name__ == '__main__':
    main(sys.argv[1])
