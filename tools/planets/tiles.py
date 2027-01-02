"""近づいたときに読み込む、細かい地図(FR-85)を作る。

  PLANET_CACHE=<取り込んだ地図の置き場所> python tiles.py <出力先> [mercury venus earth moon mars]

北緯67.5度から南緯67.5度までは、11.25度四方の区画に分ける(1枚が512画素。赤道で、1周が16384画素)。
それより極の側は、極を中心にして、緯度60度までの円を1枚に描く。区画の番号は、行が北から、列が西経180度から数えたもの。
  photo   探査機の写真。明るさだけを使う。離れて見るときの、全球の地図(<天体>-photo など)も、同じ元から作る
  tone    見た目の色の、明るさ。色合いは、もとの地図(rocks.py)のものを使う
  relief  地面の傾き。上半分が東、下半分が北への勾配。極の図では、図の右と下への勾配。入れ方は rocks.relief と同じ
  height  標高。1枚を n×n の升目に分けた平均。形は pack_heights のとおり
"""
import os
import sys
import zlib
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

import numpy as np
from PIL import Image
from scipy.ndimage import binary_dilation, gaussian_filter, grey_closing, map_coordinates, maximum_filter, uniform_filter

import earth
import eye
import rocks
from remote import CACHE, USGS, VENUS_BASE, Map

WIDE, TALL = 16384, 8192  # 全球での画素の数
TILE = 512
ROWS, COLUMNS = range(2, 14), range(32)  # 北緯67.5度から、南緯67.5度まで
CAP = 2560      # 極の図の、1辺の画素の数
REACH = 30      # 極の図の端までの角度(度)
STEEP = {'moon': 0.7, 'mars': 0.55}  # 傾きの画像に入れる、いちばん急な勾配。src/world/fine.ts と同じ値にする

# 元の地図と、縮めた後の幅と、左の端の経度と、1行を作るのに読む行の数の上限と、使う色の番号
SOURCES = {
    'mercury-photo': ('Mercury_MESSENGER_MDIS_Basemap_BDR_Mosaic_Global_166m.tif', 2 * WIDE, -180, 99, 0),
    'mercury-tone': ('Mercury_MESSENGER_MDIS_Basemap_MD3Color_Mosaic_Global_665m.tif', WIDE, -180, 99, 1),
    'mercury-height': ('Mercury_Messenger_USGS_DEM_Global_665m_v2.tif', WIDE, 0, 99, 0),
    'venus-photo': ('Venus_Magellan_C3-MDIR_Global_Mosaic_2025m.tif', WIDE, -180, 99, 0),
    'venus-height': ('Venus_Magellan_Topography_Global_4641m_v02.tif', WIDE // 2, -180, 99, 0),
    'moon-photo': ('Lunar_LRO_LROC-WAC_Mosaic_global_100m_June2013.tif', 2 * WIDE, -180, 99, 0),
    'moon-tone': ('Lunar_Clementine_UVVIS_750nm_Global_Mosaic_118m_v2.1.tif', WIDE, -180, 99, 0),
    'moon-height': ('Lunar_LRO_LOLA_Global_LDEM_118m_Mar2014.tif', WIDE, -180, 99, 0),
    'mars-photo': ('Mars_MO_THEMIS-IR-Day_mosaic_global_100m_v12.tif', 2 * WIDE, 0, 2, 0),
    'mars-height': ('Mars/HRSC_MOLA_Blend/Mars_HRSC_MOLA_BlendDEM_Global_200mp_v2.tif', WIDE, -180, 4, 0),
}
# 写真の見せ方: 平均の明るさ(線形)と、コントラスト(べき乗)
TONES = {'mercury': (0.26, 1.15), 'venus': (0.24, 2.2), 'moon': (0.24, 1.0), 'mars': (0.26, 1.7)}
GRID = {'mercury': 128, 'venus': 128, 'earth': 256, 'moon': 256, 'mars': 256}  # 標高の、1区画の升目の数(1辺)
QUALITY = {'photo': 40, 'tone': 60, 'relief': 30}
FLAT = {'mercury': (45, 65), 'moon': (40, 60)}  # tone は、この緯度から極へ向けて、細かい明暗を弱める。写真に、起伏の影が強く写り込んでいるため


# ---- 元の地図を、全球の升目に ----

def whole(name):
    """元の地図を縮めて、ファイルに取っておく。写真は0、標高は NaN が、値のない所"""
    path = os.path.join(CACHE, f'fine-{name}.npy')
    if os.path.exists(path):
        return np.load(path, mmap_mode='r')
    os.makedirs(CACHE, exist_ok=True)
    if name == 'earth-height':
        np.save(path + '.part.npy', earth.whole())
        os.replace(path + '.part.npy', path)
        return np.load(path, mmap_mode='r')
    file, wide, left, most, band = SOURCES[name]
    source = Map(USGS + file)
    tall, photo = wide // 2, source.dtype == np.uint8
    out = np.lib.format.open_memmap(path + '.part.npy', 'w+', np.uint8 if photo else np.float32, (tall, wide))
    cut, edges = (np.linspace(0, size, count + 1).round().astype(int) for size, count in ((source.width, wide), (source.height, tall)))
    shift = round((left + 180) / 360 * wide)
    bands = 16

    def block(top):
        rows = range(top, min(top + bands, tall))
        data = source.rows(edges[rows[0]], max(1, edges[rows[-1] + 1] - edges[rows[0]]), band)
        for i in rows:
            first, last = edges[i] - edges[rows[0]], max(edges[i] + 1, edges[i + 1]) - edges[rows[0]]
            count = min(most, last - first)
            part = data[first + (last - first - count) // 2:][:count]
            good = source.valid(part)
            total, known = (np.add.reduceat(a.sum(0), cut[:-1]) for a in (np.where(good, part, 0).astype(np.float32), good.astype(np.float32)))
            line = total / np.maximum(known, 1)
            out[i] = np.roll(np.where(known > 0, np.clip(line.round(), 1, 255) if photo else line, 0 if photo else np.nan), shift)
    with ThreadPoolExecutor(20) as pool:
        list(pool.map(block, range(0, tall, bands)))
    out.flush()
    del out
    os.replace(path + '.part.npy', path)
    return np.load(path, mmap_mode='r')


def clean(data):
    """金星のレーダーの地図から、使えない所を除く(0にする)。

    観測のすき間のふちの暗い画素、帯の継ぎ目に沿った細い暗い点、一様な値(およそ100)で塗りつぶしてある所の3つ。
    高い緯度の画素は、横に引き伸ばしてあるので、調べる幅も、それに合わせて広げる
    """
    out, band, edge, wrap = np.array(data), TALL // 32, 16, 256
    for top in range(0, TALL, band):
        a = np.pad(data[np.clip(np.arange(top - edge, top + band + edge), 0, TALL - 1)], ((0, 0), (wrap, wrap)), 'wrap')
        stretch = np.cos(np.radians(min(abs(90 - (top + band / 2) * 180 / TALL), 86)))
        size = lambda n: (n, round(n / stretch) | 1)
        lost, value = a == 0, a.astype(np.float32)
        level = uniform_filter(value, size(9))
        plain = (uniform_filter(value * value, size(9)) - level ** 2 < 0.35) & (np.abs(level - 100.5) < 2.5)
        bad = maximum_filter(lost, size(5)) | maximum_filter(a < 0.72 * grey_closing(a, size(5)), size(3)) | maximum_filter(plain, size(11))
        out[top:top + band] = np.where(bad, 0, a)[edge:-edge, wrap:-wrap]
    return out


def mend(data, lost):
    """欠けた所を、まわりからならして補う"""
    if not lost.any():
        return
    step = data.shape[1] // rocks.WIDE
    blocks = lambda a: a.reshape(rocks.TALL, step, rocks.WIDE, step).astype(np.float32).sum((1, 3))
    count = blocks(~lost)
    base = rocks.patch(blocks(np.where(lost, 0, data)) / np.maximum(count, 1), count / step ** 2)
    row, column = np.nonzero(lost)
    data[lost] = map_coordinates(base, [np.clip((row + 0.5) / step - 0.5, 0, rocks.TALL - 1), ((column + 0.5) / step - 0.5) % rocks.WIDE], order=1, mode='grid-wrap')
    print('  欠け', round(rocks.mean(1 - count / step ** 2), 5), flush=True)


def metres(body):
    """基準面からの標高(m)。全球の升目。欠けているのは、金星の観測のすき間"""
    data = np.array(whole(f'{body}-height'), np.float32)
    data *= 0.5 if body in ('moon', 'mercury') else 1
    data -= VENUS_BASE if body == 'venus' else 0
    mend(data, ~np.isfinite(data))
    return data


# ---- 区画と、極の図 ----

def cells(data, row, column, edge=0):
    """区画の中の値。edge だけ、まわりも読む。data は、幅が WIDE の整数倍か、整数分の1"""
    size = TILE * data.shape[1] // WIDE
    across = np.arange(column * size - edge, (column + 1) * size + edge) % data.shape[1]
    return np.asarray(data[row * size - edge:(row + 1) * size + edge])[:, across]


def shrink(a, size, lost=None):
    """size×size の升目に平均する。lost は、値のない所に入っている数"""
    k = len(a) // size
    if k == 1 and lost is None:
        return a.astype(np.float32)
    good = (np.isfinite(a) if lost is None else a != lost).reshape(size, k, size, k)
    total = np.where(good, a.reshape(size, k, size, k), 0).astype(np.float32).sum((1, 3))
    count = good.sum((1, 3))
    return np.where(count > 0, total / np.maximum(count, 1), np.nan).astype(np.float32)


def close(a, base, wide=1):
    """欠けた所を、すぐまわりの値で埋める。広い欠けの奥は、全球の地図の値 base にする。wide は、横の画素が縦よりどれだけ詰まっているか"""
    good = np.isfinite(a).astype(np.float32)
    if good.all():
        return a
    value, left, out = np.where(good > 0, a, 0).astype(np.float32), 1 - good, np.zeros_like(good)
    for pixels in (1, 2.5, 6, 15):
        weight = gaussian_filter(good, (pixels, pixels * wide))
        share = np.clip(weight * 3, 0, 1) * left
        out += gaussian_filter(value, (pixels, pixels * wide)) / np.maximum(weight, 1e-6) * share
        left -= share
    return np.where(good > 0, value, out + left * base)


def round_pole(data, pole, size, fine=3, lost=None):
    """極を中心にした図。右が経度0度、下が東経90度の向きで、極からの角度に比例して離れる。1画素の中の fine×fine の点を平均する"""
    tall, wide = data.shape
    total, count = np.zeros((size, size), np.float32), np.zeros((size, size), np.float32)
    centre = (np.arange(size) + 0.5) / size * 2 - 1
    for a in range(fine):
        for b in range(fine):
            x = (centre + ((a + 0.5) / fine - 0.5) * 2 / size)[None, :] * REACH
            y = (centre + ((b + 0.5) / fine - 0.5) * 2 / size)[:, None] * REACH
            away = np.hypot(x, y)
            row = away / 180 * tall - 0.5
            row = row if pole > 0 else tall - 1 - row
            column = (np.degrees(np.arctan2(y, x * np.ones_like(y))) + 180) / 360 * wide - 0.5
            low, left = np.clip(np.floor(row).astype(int), 0, tall - 2), np.floor(column).astype(int)
            v, u = np.clip(row - low, 0, 1).astype(np.float32), (column - left).astype(np.float32)
            for i, j, share in ((0, 0, (1 - v) * (1 - u)), (0, 1, (1 - v) * u), (1, 0, v * (1 - u)), (1, 1, v * u)):
                value = data[low + i, (left + j) % wide]
                good = np.isfinite(value) if lost is None else value != lost
                total += np.where(good, value, 0) * share
                count += good * share
    return np.where(count > 0.02, total / np.maximum(count, 1e-6), np.nan)


def disc(size):
    """極の図での、極からの角度(図の端を1とする)と、経度の向き"""
    at = (np.arange(size) + 0.5) / size * 2 - 1
    x, y = np.meshgrid(at, at)
    away = np.hypot(x, y)
    return away, x / np.maximum(away, 1e-6), y / np.maximum(away, 1e-6)


def trim(picture, level):
    """極の図の、使わない四隅を、一様な値で埋める"""
    away, _, _ = disc(len(picture))
    return np.where(away > 1.01, level, picture)


# ---- 入れ方 ----

def webp(path, picture, quality):
    Image.fromarray(picture).convert('RGB').save(path, 'WEBP', quality=quality, method=6)


def pack_slope(slope, steep):
    t = np.clip(slope / steep, -1, 1)
    return ((np.sign(t) * np.sqrt(np.abs(t)) * 127) + 128).round().astype(np.uint8)


def pack_heights(grid):
    """標高の升目。刻みは、地面が荒いほど粗くする。

    先頭の2バイトが刻み(0.5 m の何倍か)。続けて、左・上・左上の値からの予想との差を、正負を交互にした数に直し、
    下の桁と上の桁に分けて並べる。全体を deflate で縮める
    """
    guess = lambda q: np.where(q[:-1, :-1] >= np.maximum(q[1:, :-1], q[:-1, 1:]), np.minimum(q[1:, :-1], q[:-1, 1:]), np.where(
        q[:-1, :-1] <= np.minimum(q[1:, :-1], q[:-1, 1:]), np.maximum(q[1:, :-1], q[:-1, 1:]), q[1:, :-1] + q[:-1, 1:] - q[:-1, :-1]))
    rough = float(np.sqrt(np.mean((grid[1:, 1:] - guess(grid)) ** 2)))
    half = int(np.clip(round(0.63 * rough * 2), 4, 80))  # 2〜40 m
    q = np.round(grid / (half / 2)).astype(np.int32)
    change = q.copy()
    change[0, 1:] = np.diff(q[0])
    change[1:, 0] = np.diff(q[:, 0])
    change[1:, 1:] = q[1:, 1:] - guess(q)
    code = ((change << 1) ^ (change >> 31)).astype(np.uint16)
    raw = np.uint16([half]).tobytes() + (code & 255).astype(np.uint8).tobytes() + (code >> 8).astype(np.uint8).tobytes()
    squeeze = zlib.compressobj(9, zlib.DEFLATED, -15)
    return squeeze.compress(raw) + squeeze.flush()


def tone(value, mean, body):
    """写真の値を、画像に入れる明るさへ。rocks.py の地図と同じ入れ方"""
    gain, power = TONES[body]
    return (eye.encode(gain * (value / mean) ** power) * 255).round().astype(np.uint8)


# ---- 天体ごとに ----

def photo(folder, body):
    data = whole(f'{body}-photo')
    data = clean(data) if body == 'venus' else data
    step = data.shape[1] // rocks.WIDE
    coarse = np.zeros((rocks.TALL, rocks.WIDE), np.float32)
    known = np.zeros_like(coarse)
    for top in range(0, rocks.TALL, 64):
        part = np.asarray(data[top * step:(top + 64) * step]).reshape(64, step, rocks.WIDE, step)
        known[top:top + 64] = (part > 0).mean((1, 3))
        coarse[top:top + 64] = part.astype(np.float32).sum((1, 3)) / np.maximum((part > 0).sum((1, 3)), 1)
    base = rocks.patch(coarse, known)
    mean = rocks.mean(base)
    name = {'mars': 'mars-infra', 'venus': 'venus-radar'}.get(body, f'{body}-photo')
    rocks.save(os.path.dirname(folder), name, np.repeat(tone(base, mean, body)[..., None], 3, 2), 88 if body == 'venus' else 80)
    print(body, '写真の平均', round(mean, 1), '欠け', round(1 - rocks.mean(known), 4), flush=True)

    def fill(a, lat, lon, wide=1):
        if np.isfinite(a).all():
            return a
        at = [(90 - lat) / 180 * rocks.TALL - 0.5, ((lon + 180) / 360 * rocks.WIDE - 0.5) % rocks.WIDE]
        return close(a, map_coordinates(base, [b * np.ones_like(a) for b in at], order=1, mode='grid-wrap'), wide)

    def jobs():
        edge = 48  # 区画の境で、補い方が変わらないように、まわりも読む
        at = (np.arange(-edge, TILE + edge) + 0.5) / TILE
        for row in ROWS:
            for column in COLUMNS:
                part = shrink(cells(data, row, column, edge * data.shape[1] // WIDE), TILE + 2 * edge, 0)
                lat = 90 - (row + at)[:, None] * 11.25
                part = fill(part, lat, (column + at)[None, :] * 11.25 - 180, 1 / np.cos(np.radians(lat[len(lat) // 2, 0])))
                yield f'{row:02d}-{column:02d}', tone(part[edge:-edge, edge:-edge], mean, body)
        away, x, y = disc(CAP)
        for name, pole in (('n', 1), ('s', -1)):
            part = fill(round_pole(data, pole, CAP, 3, 0), pole * np.maximum(90 - away * REACH, 0), np.degrees(np.arctan2(y, x)))
            yield name, trim(tone(part, mean, body), int(tone(np.float32([mean]), mean, body)[0]))
    return jobs(), QUALITY['photo']


def finer(folder, body):
    """見た目の色の明るさ。全球の地図(rocks.py)に、それより細かい明暗だけを足す"""
    data = np.array(whole(f'{body}-tone'), np.float32)
    mend(data, binary_dilation(data < 4, iterations=3))  # 欠けた所のふちは、値が乱れている
    data = np.maximum(data, 4) ** (0.55 if body == 'mercury' else 1)  # 水星の元の画像は、明暗を引き伸ばしてあるので、rocks.py と同じだけ縮める
    picture = np.asarray(Image.open(os.path.join(os.path.dirname(folder), f'{body}.webp')).convert('RGB')).astype(np.float32) @ np.float32([0.299, 0.587, 0.114]) / 255
    step = WIDE // rocks.WIDE
    smooth = data.reshape(rocks.TALL, step, rocks.WIDE, step).mean((1, 3))

    def rise(grid, top, left, size, count):  # 全球の地図の升目を、区画の画素へ、まわりの4点から広げる
        y = np.clip((top + (np.arange(count) + 0.5) / count * size) * rocks.TALL / 180 - 0.5, 0, rocks.TALL - 1.001)
        x = (left + (np.arange(count) + 0.5) / count * size) * rocks.WIDE / 360 - 0.5
        i, j = y.astype(int), np.floor(x).astype(int)
        v, u = (y - i)[:, None].astype(np.float32), (x - j)[None, :].astype(np.float32)
        get = lambda a, b: grid[i + a][:, (j + b) % rocks.WIDE]
        return (get(0, 0) * (1 - u) + get(0, 1) * u) * (1 - v) + (get(1, 0) * (1 - u) + get(1, 1) * u) * v

    def jobs():
        for row in ROWS:
            for column in COLUMNS:
                part = shrink(cells(data, row, column), TILE)
                at = (row * 11.25, column * 11.25, 11.25, TILE)
                away = np.clip((np.abs(90 - (row + (np.arange(TILE) + 0.5) / TILE) * 11.25) - FLAT[body][0]) / (FLAT[body][1] - FLAT[body][0]), 0, 1)
                keep = (1 - away * away * (3 - 2 * away))[:, None]
                linear = (rise(picture, *at) ** 2.2) * (part / np.maximum(rise(smooth, *at), 1e-3)) ** keep
                yield f'{row:02d}-{column:02d}', (np.clip(linear, 0, 1) ** (1 / 2.2) * 255).round().astype(np.uint8)
    return jobs(), QUALITY['tone']


def relief(folder, body, height):
    steep, step = STEEP[body], np.pi / TALL * rocks.RADIUS[body] * 1000

    def jobs():
        for row in ROWS:
            lat = np.radians(90 - (row * TILE + np.arange(TILE) + 0.5) * 180 / TALL)
            for column in COLUMNS:
                part = cells(height, row, column, 1)
                east = (part[1:-1, 2:] - part[1:-1, :-2]) / (2 * step * np.cos(lat)[:, None])
                north = (part[:-2, 1:-1] - part[2:, 1:-1]) / (2 * step)
                yield f'{row:02d}-{column:02d}', np.vstack([pack_slope(east, steep), pack_slope(north, steep)])
        away, x, y = disc(CAP)
        turn = away * np.radians(REACH)
        wider = np.maximum(turn, 1e-6) / np.sin(np.maximum(turn, 1e-6))  # 図の、極を回る向きの伸び
        for name, pole in (('n', 1), ('s', -1)):
            part = round_pole(height, pole, CAP)
            down, across = np.gradient(part, 2 * np.radians(REACH) * rocks.RADIUS[body] * 1000 / CAP)
            out, round_ = across * x + down * y, (down * x - across * y) * wider
            yield name, np.vstack([trim(pack_slope(a, steep), 128) for a in (out * x - round_ * y, out * y + round_ * x)])
    return jobs(), QUALITY['relief']


def heights(folder, body, height):
    size = GRID[body]

    def jobs():
        for row in ROWS:
            for column in COLUMNS:
                yield f'{row:02d}-{column:02d}', shrink(cells(height, row, column), size)
        for name, pole in (('n', 1), ('s', -1)):
            part = round_pole(height, pole, CAP * size // TILE, 4)
            yield name, trim(part, float(part[0].mean()))
    return jobs(), None


def write(job):
    path, picture, quality = job
    if quality is None:
        with open(path + '.bin', 'wb') as out:
            out.write(pack_heights(picture))
        return os.path.getsize(path + '.bin')
    webp(path + '.webp', picture, quality)
    return os.path.getsize(path + '.webp')


if __name__ == '__main__':
    folder, *names = sys.argv[1:]
    only = os.environ.get('ONLY', '').split(',') if os.environ.get('ONLY') else None
    for body in names or ('mercury', 'venus', 'earth', 'moon', 'mars'):
        sets = {}
        if f'{body}-photo' in SOURCES:
            sets['photo'] = lambda: photo(folder, body)
        if f'{body}-tone' in SOURCES:
            sets['tone'] = lambda: finer(folder, body)
        height = metres(body) if only is None or {'relief', 'height'} & set(only) else None
        if body in STEEP:
            sets['relief'] = lambda: relief(folder, body, height)
        sets['height'] = lambda: heights(folder, body, height)
        for name, make in sets.items():
            if only and name not in only:
                continue
            place = f'{folder}/{body}/{name}'
            os.makedirs(place, exist_ok=True)
            jobs, quality = make()
            with ProcessPoolExecutor(4) as pool:
                sizes = list(pool.map(write, ((f'{place}/{at}', picture, quality) for at, picture in jobs), chunksize=4))
            print(f'{body:8s}{name:7s}{len(sizes)}枚 {sum(sizes) / 1e6:6.1f} MB  平均 {sum(sizes[:384]) / len(sizes[:384]) / 1024:5.1f} kB  極 {[round(s / 1024) for s in sizes[384:]]} kB', flush=True)
