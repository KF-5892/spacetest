"""木星・土星・天王星・海王星の地図を、ハッブル宇宙望遠鏡の画像から作る(hubble.py の手順で)。

  python giants.py <出力先> [jupiter saturn uranus neptune]

色: フィルターごとの反射の割合の地図から、目で見た色を計算し(eye.py)、円盤全体の色を、
地上から測った B・V・Rc の幾何アルベド(Mallama et al. 2017)と突き合わせて直す。
見えない緯度は、見えているいちばん端の緯度の平均の色で埋める。
"""
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter1d, median_filter

import eye
import hubble

LEVEL = 0.5  # 画像に入れるときの、平均の明るさ(rocks.py と同じ)

# 地図の幅、観測計画と対象の名、見た目の色に使うフィルター、重ねる色(雲の高さが分かる、メタンの吸う波長)、
# 輪の範囲(km)、輪郭を探すとき赤道の両側で除く角度、宇宙線とみなす明るさの段差、
# 開始からの時間(1回転と少し)、使う範囲の端(縁での、こちらを向く度合い)
JOBS = {
    'jupiter': (4096, 'ifcu', 'JUPITER-MAPS', ['F395N', 'F467M', 'F502N', 'F631N', 'F658N'], 'FQ889N', None, 0, 0.18, 9.8, 0.18),
    'saturn': (2048, 'ifcu', 'SATURN-MAPS', ['F395N', 'F467M', 'F502N', 'F631N', 'F763M'], 'FQ889N', (74000, 141200), 30, 0.25, 30, 0.18),
    'uranus': (1024, 'ifmk', 'URANUS-MAPS', ['F467M', 'F547M', 'F657N'], 'F845M', None, 0, 0.6, 60, 0.3),
    'neptune': (1024, 'ifmk', 'NEPTUNE-MAPS', ['F467M', 'F547M', 'F657N'], 'F845M', None, 0, 0.9, 60, 0.3),
}


def fill(values, edge, hidden):
    """見えない緯度を埋める。見えている端から edge 行の間で、経度の向きにならした色へ移していく。hidden: 輪と影に隠れた緯度(度)"""
    tall = values.shape[0]
    lat = 90 - (np.arange(tall) + 0.5) * 180 / tall
    known = np.isfinite(values).mean(1) > 0.97
    rows = np.nonzero(known)[0]
    top, bottom = rows.min(), rows.max()
    # まん中の値を使う。雲1つの明るさに引かれないように
    mean = np.array([np.nanmedian(row) if ok else np.nan for row, ok in zip(values, known)])
    out = np.where(np.isfinite(values), values, mean[:, None])
    if hidden:
        lost = (lat > hidden[0]) & (lat < hidden[1])
        out[lost] = np.nan
    for whole, first, step in ((top > 2, top, 1), (bottom < tall - 3, bottom, -1)):
        if not whole:
            continue
        inside = first + step * np.arange(edge)
        colour = np.nanmedian(mean[inside])
        share = np.linspace(0, 1, edge)
        share = (share * share * (3 - 2 * share))[:, None]
        out[inside] = colour + (out[inside] - colour) * share
        out[slice(0, first) if step > 0 else slice(first + 1, tall)] = colour
    good = np.nonzero(np.isfinite(out).all(1))[0]
    for i in np.nonzero(~np.isfinite(out).all(1))[0]:
        below, above = good[good < i].max(), good[good > i].min()
        share = (i - below) / (above - below)
        share = share * share * (3 - 2 * share)
        out[i] = out[below] * (1 - share) + out[above] * share
    return out, lat[[bottom, top]]


def make(name, folder):
    wide, program, target, seen, deep, ring, avoid, spiky, hours, floor = JOBS[name]
    tall = wide // 2
    shots = hubble.exposures(program, target)
    start = min(shot['when'] for shot in shots)
    maps, waves = {}, []
    for band in seen + [deep]:
        picked = [shot for shot in shots if shot['filter'] == band and (shot['when'] - start).total_seconds() < hours * 3600]
        centre, width = picked[0]['first'].get('PHOTPLAM') or picked[0]['second']['PHOTPLAM'], picked[0]['first'].get('PHOTBW') or picked[0]['second']['PHOTBW']
        light = eye.sunlight(centre / 10, width / 10 * 2.355)

        def load(info):
            shot = hubble.Shot(info, name, light, spiky).locate(avoid)
            shot.ring = ring
            return shot
        with ThreadPoolExecutor(4) as pool:
            loaded = list(pool.map(load, picked))
        flat, best, k = hubble.assemble(loaded, wide, tall, floor)
        maps[band], limits = fill(flat, tall // (30 if ring or wide > 2048 else 10), (-1.6, 5.0) if ring else None)
        if band != deep:
            waves.append(centre / 10)
        spread = max(shot.spread for shot in loaded) / np.sqrt(abs(np.linalg.det(loaded[0].matrix)))
        print(f'{name} {band} {centre / 10:.1f}nm {len(loaded)}枚 {picked[0]["when"]:%Y-%m-%d %H:%M}〜 輪郭のばらつき{spread:.2f}画素 見えた緯度{limits.round(0)} 平均{np.nanmean(maps[band]):.3f} k={k[0]}', flush=True)
    colour = np.stack([maps[band] for band in seen], -1) @ eye.matrix(waves).T
    area = np.cos(np.radians(90 - (np.arange(tall) + 0.5) * 180 / tall))[:, None, None]
    mean = (colour * area).sum((0, 1)) / (area.sum() * wide)
    goal = eye.disc(name)
    print(f'{name} 画像から求めた色 {(mean / mean[1]).round(3)} 測光の色 {(goal / goal[1]).round(3)}')
    # 画像の色と測光の色の、中間(比の平均)をとる
    hue = np.sqrt(mean / mean[1] * goal / goal[1])
    colour *= hue / mean / hue.max()  # 平均のいちばん明るい原色を1に
    picture = Image.fromarray((eye.encode(colour * LEVEL) * 255).round().astype(np.uint8))
    calm = median_filter(maps[deep], 15)
    maps[deep] = np.where(maps[deep] < 0.8 * calm, calm, maps[deep])  # 写真の中央に写る、検出器の暗い点を消す
    methane = np.clip(maps[deep] / np.percentile(maps[deep], 99.8), 0, 1) ** 0.7
    methane = Image.fromarray((methane * 255).round().astype(np.uint8))
    if wide > 2048:
        picture.save(f'{folder}/{name}.webp', quality=86, method=6)
        picture = picture.resize((2048, 1024), Image.BOX)
        methane = methane.resize((2048, 1024), Image.BOX)
    how = {'quality': 90} if wide >= 2048 else {'lossless': True}
    picture.save(f'{folder}/{name}-small.webp', method=6, **how)
    methane.save(f'{folder}/{name}-deep-small.webp', method=6, **how)


if __name__ == '__main__':
    for planet in sys.argv[2:] or JOBS:
        make(planet, sys.argv[1])
