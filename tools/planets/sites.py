"""実際の地形に降りる場所の、標高と写真を作る。

  PLANET_CACHE=<取り込んだ地図の置き場所> python sites.py <出力先> [場所の名前 ...]

1つの場所は、中心が同じ正方形を、4倍ずつ広げながら数枚重ねたもの。中心に近いほど細かい。
  写真  明るさだけの WebP。光と影は、元の写真のもの。色合いは、別の小さな画像(tint.webp)に分ける
  標高  16ビットの整数。前の値との差にして、上位と下位のバイトを分けてから圧縮する(height.bin)
  説明  site.json。それぞれの正方形の広さ、画素の数、標高の単位と基準、日ざしの向き。
        top は、写真のいちばん明るい値にあたる、宇宙から見た地図(public/planets)での明るさ

元の地図と写真は、USGS が公開しているもの(window.py と remote.py で、必要な所だけを取り寄せる)。
"""
import json
import os
import sys
import zlib
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates, zoom

from remote import CACHE, USGS, VENUS_BASE, fetch
from window import RADIUS, degrees_at, fill, grid, look

HERE = os.path.dirname(os.path.abspath(__file__))
GLOBES = os.path.join(HERE, '..', '..', 'public', 'planets')
ARD = 'https://astrogeo-ard.s3.us-west-2.amazonaws.com/'

HRSC = USGS + 'Mars/HRSC_MOLA_Blend/Mars_HRSC_MOLA_BlendDEM_Global_200mp_v2.tif'
CTX = USGS + 'Mars/Mars_MRO_CTX_Equi_Mosaics_Robbins/{0}/MC{1:02d}_{0}.16bit.tif'
CTX_BLACK = 15.8  # CTX の地図で、光のない所の値
SLDEM = USGS + 'LolaKaguya_Topo/Lunar_LRO_LOLAKaguya_DEMmerge_60N60S_512ppd.tif'
LOLA = USGS + 'Lunar_LRO_LOLA_Global_LDEM_118m_Mar2014.tif'
WAC = USGS + 'Lunar_LRO_LROC-WAC_Mosaic_global_100m_June2013.tif'
WAC_OFF = (100, 100)  # この地図は、標高やほかの写真より、東と南へ100 m(1画素)ずれている
POLE = USGS + 'Lunar_safed/LMAP/SouthPolar/'
KAGUYA = 'kaguya_terrain_camera_usgs_dtms_v2_equi'
KAGUYA_DTM = 'kaguya_terrain_camera_usgs_dtms'  # 新しい版(v2)の標高は、図法を変えたときに列が重なり、行が抜けていて、網目が出る
CTX_DTM = 'mro_ctx_controlled_usgs_dtms'
MDIS = USGS + 'Mercury_MESSENGER_MDIS_Basemap_BDR_Mosaic_Global_166m.tif'
MERCURY = USGS + 'Mercury_Messenger_USGS_DEM_Global_665m_v2.tif'
MDIS_2013 = USGS + 'Mercury_MESSENGER_mosaic_global_250m_2013.tif'
RADAR = USGS + 'Venus_Magellan_{}Look_mosaic_global_{}.tif'
MAGELLAN = USGS + 'Venus_Magellan_Topography_Global_4641m_v02.tif'

# 場所。levels は、外側から順に(中心から端までの距離 km, 写真の画素数, 標高の点の数)。sun は、細かい写真の日ざしの方位と高さ。
# 月と水星では、太陽がほぼ赤道の真上にあるので、方位が決まれば高さも決まる(check_sites.py)。wide は、月の広い範囲の写真の日ざし。
# off は、広い範囲の写真の地図が、標高に対して東と南へずれている距離(m)。細かい写真や、標高から求めた陰影と重ねて測った。
# match は、細かい標高の部分図が1枚ずつ違う向きへずれている所。1枚ずつ写真に合わせ、合わせられないものは使わない
PLACES = {
    'jezero': dict(body='mars', centre=(18.465, 77.42), sun=(269, 45), off=(-121, 164),
                   levels=((512, 2048, 1024), (128, 3072, 1024), (32, 4096, 1024), (8, 3072, 1024), (2, 4096, 1024))),
    'gale': dict(body='mars', centre=(-4.70, 137.40), sun=(281, 45), off=(-59, 111),
                 levels=((512, 2048, 1024), (128, 3072, 1024), (32, 4096, 1024), (8, 3072, 1024), (2, 4096, 1024))),
    'coprates': dict(body='mars', centre=(-13.50, -62.95), sun=(295, 42), off=(31, -31),
                     levels=((512, 2048, 1024), (128, 3072, 1024), (32, 4096, 1024), (8, 3072, 1024))),
    'olympus': dict(body='mars', centre=(17.85, -133.38), sun=(255, 45), match=True,
                    levels=((512, 2048, 1024), (128, 3072, 1024), (32, 4096, 1024), (8, 3072, 1024))),
    'apollo17': dict(body='moon', centre=(20.17, 30.75), sun=(258, 29), wide=(260, 24),
                     levels=((512, 2048, 1024), (128, 3072, 1024), (32, 3072, 1024), (6, 3072, 1024), (1.5, 3072, 1024))),
    'tycho': dict(body='moon', centre=(-43.30, -11.22), sun=(310, 34), wide=(291, 21), orbits=('01697', '01698', '01699', '01700', '01701'),
                  levels=((512, 2048, 1024), (128, 3072, 1024), (40, 4096, 1024), (10, 2304, 1024))),
    'hadley': dict(body='moon', centre=(26.05, 3.58), sun=(242, 44), wide=(259, 20), orbits=('01683', '01684', '01685', '01686', '01687'),
                   levels=((512, 2048, 1024), (128, 3072, 1024), (32, 4096, 1024), (8, 2048, 1024))),
    'shackleton': dict(body='moon', centre=(-89.80, 129.0), sun=(240, 1.5),
                       levels=((512, 2048, 1024), (128, 3072, 1024), (32, 4096, 1024), (8, 3072, 1024))),
    'caloris': dict(body='mercury', centre=(30.5, 163.2), sun=(262, 13), off=(2200, 600), map=MDIS_2013,  # 新しいほうの地図は、光の向きの違う写真が入り交じる
                    levels=((1600, 3072, 1024), (512, 4096, 1024), (128, 2048, 768))),
    'rachmaninoff': dict(body='mercury', centre=(27.6, 57.4), sun=(102, 22),
                         levels=((1600, 3072, 1024), (512, 4096, 1024), (128, 2048, 768))),
    'enterprise': dict(body='mercury', centre=(-37.4, 73.0), sun=(282, 15),
                       levels=((1600, 3072, 1024), (512, 4096, 1024), (128, 2048, 768))),
    'maxwell': dict(body='venus', centre=(65.2, 3.3), sun=(270, 90),
                    levels=((1600, 1536, 1024), (512, 4096, 512), (128, 3072, 256))),
    'maat': dict(body='venus', centre=(0.6, -165.4), sun=(270, 90),
                 levels=((1600, 1536, 1024), (512, 4096, 512), (128, 3072, 256))),
}


def shifted(centre, body, off):
    """東と南へ off (m) だけ離れた地点"""
    lat, lon = degrees_at(centre, RADIUS[body], off[0], -off[1])
    return float(lat), float(lon)


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def blur(a, known, metres, step):
    """欠けた所を除いてならす。広くならすときは、縮めてから行う"""
    sigma = metres / step
    f = max(1, min(int(sigma / 6), min(a.shape) // 2))
    known = known.astype(np.float32)
    a = np.where(known > 0, a, 0).astype(np.float32) * known
    if f > 1:
        tall, wide = a.shape[0] // f, a.shape[1] // f
        shrink = lambda b: b[:tall * f, :wide * f].reshape(tall, f, wide, f).mean((1, 3))
        value, share = (gaussian_filter(shrink(b), sigma / f, mode='nearest') for b in (a, known))
        out = value / np.maximum(share, 1e-5)
        at = np.meshgrid(*[(np.arange(n) + 0.5) / f - 0.5 for n in a.shape], indexing='ij')
        return map_coordinates(out, at, order=1, mode='nearest').astype(np.float32)
    return gaussian_filter(a, sigma, mode='nearest') / np.maximum(gaussian_filter(known, sigma, mode='nearest'), 1e-5)


def inside(a, wide, narrow, count):
    """中心が同じ、半分の幅 wide の正方形の配列から、narrow の部分を count 個の格子で取り出す"""
    at = ((np.arange(count) + 0.5) / count * 2 * narrow - narrow + wide) / (2 * wide) * a.shape[0] - 0.5
    return map_coordinates(a, np.meshgrid(at, at, indexing='ij'), order=1, mode='nearest').astype(np.float32)


def nest(coarse, fine, wide, narrow):
    """粗いほうの中心へ、細かいほうを縮めて入れる。重なりの境では、少しずつ移す"""
    n = coarse.shape[0]
    count = int(round(n * narrow / wide))
    m = fine.shape[0]
    if m >= count:  # 平均しながら縮める
        cut = np.linspace(0, m, count + 1).round().astype(int)
        size = np.diff(cut)
        small = np.add.reduceat(np.add.reduceat(fine.astype(np.float64), cut[:-1], 0), cut[:-1], 1) / size[:, None] / size[None, :]
    else:
        small = inside(fine, narrow, narrow, count)
    first = (n - count) // 2
    edge = np.minimum(np.arange(count) + 0.5, count - np.arange(count) - 0.5) / count
    share = smooth(np.minimum(edge[:, None], edge[None, :]) / 0.12)
    out = coarse.copy()
    part = out[first:first + count, first:first + count]
    out[first:first + count, first:first + count] = part * (1 - share) + small * share
    return out


def mend(a, known):
    """欠けた所を、まわりからなめらかにふさぐ。縮めた絵でふさぎ、広げながら戻す"""
    if known.all() or min(a.shape) < 4 or not known.any():
        return a
    tall, wide = (a.shape[0] + 1) // 2 * 2, (a.shape[1] + 1) // 2 * 2
    grown = ((0, tall - a.shape[0]), (0, wide - a.shape[1]))
    share = np.pad(known.astype(np.float32), grown).reshape(tall // 2, 2, wide // 2, 2).sum((1, 3))
    small = np.pad(np.where(known, a, 0).astype(np.float32), grown).reshape(tall // 2, 2, wide // 2, 2).sum((1, 3)) / np.maximum(share, 1)
    small = mend(small, share > 0)
    at = np.meshgrid(*[(np.arange(n) - 0.5) / 2 for n in a.shape], indexing='ij')
    return np.where(known, a, map_coordinates(small, at, order=1, mode='nearest')).astype(np.float32)


def reach_in(mask, step):
    """範囲の縁から、内側への距離(m)。絵の外へ続いているとみなす"""
    return distance_transform_edt(np.pad(mask, 1, constant_values=True))[1:-1, 1:-1] * step


def closed(mask, metres, step):
    """狭い穴やすきまをふさいだ範囲"""
    edge = int(metres / step) + 2
    grown = distance_transform_edt(~np.pad(mask, edge)) * step <= metres
    return mask | (distance_transform_edt(grown)[edge:-edge, edge:-edge] * step > metres)


def lay(base, jobs, step, reach, feather, ratio=False, ready=None, workers=4):
    """base の上に、細かい部分図を重ねる。reach (m) より広い範囲の違いは base に合わせ、縁は feather (m) だけぼかす。
    ratio なら、違いを差ではなく比で合わせる(写真の明るさ)。jobs は look() へ渡す値、ready は、重ねる前に行う手入れ"""
    total, weight, most = (np.zeros(base.shape, np.float32) for _ in range(3))

    def one(job):
        try:
            value, known, (r, c) = look(*job, cut=True)
        except Exception as error:  # 読めない品目は、飛ばす
            print('   読めない', job[0].rsplit('/', 1)[-1], str(error)[:80], flush=True)
            return None
        box = slice(r, r + value.shape[0]), slice(c, c + value.shape[1])
        under = base[box]
        if ready:
            value, known = ready(value, known, under)
        mask = known > 0.99
        if mask.sum() < 0.002 * base.size:
            return None
        share = smooth(reach_in(closed(mask, 300, step), step) / feather)
        if ratio:
            over = mend(value * blur(under, mask, reach, step) / np.maximum(blur(value, mask, reach, step), 1e-6), mask)
        else:
            gap = value - under
            over = under + mend(gap - blur(gap, mask, reach, step), mask)
        return box, over.astype(np.float32), share.astype(np.float32)

    with ThreadPoolExecutor(workers) as pool:
        for i in range(0, len(jobs), workers):
            for got in pool.map(one, jobs[i:i + workers]):
                if got is not None:
                    box, over, share = got
                    total[box] += over * share
                    weight[box] += share
                    most[box] = np.maximum(most[box], share)
    return base * (1 - most) + total / np.maximum(weight, 1e-6) * most


def stac(name, centre, half, body, fields):
    """USGS の一覧から、その範囲にかかる品目を選ぶ。fields は中身の種類で、/ で区切ったうちの、初めにあるものを使う"""
    import pyarrow.parquet as pq
    path = os.path.join(CACHE, name + '.parquet')
    if not os.path.exists(path):
        with open(path, 'wb') as out:
            out.write(fetch(f'{ARD}collectionindices/{name}.parquet'))
    tall = half * 1000 / RADIUS[body] * 180 / np.pi
    wide = tall / np.cos(np.radians(centre[0]))
    table = pq.read_table(path, columns=['id', 'bbox', 'assets', 'gsd'])
    out = []
    for row in table.to_pylist():
        b, have = row['bbox'], row['assets']
        middle = (b['xmin'] + b['xmax']) / 2
        if b['xmax'] - b['xmin'] > 20 or b['ymin'] > centre[0] + tall or b['ymax'] < centre[0] - tall:
            continue
        if abs((middle - centre[1] + 540) % 360 - 180) < wide + (b['xmax'] - b['xmin']) / 2:
            out.append((row['id'], [next(have[k]['href'] for k in f.split('/') if have.get(k)) for f in fields], row['gsd'], b))
    out.sort(key=lambda item: item[0])
    return [item[:3] for item in (spread(out, centre, tall, wide) if len(out) > 100 else out)]


def spread(items, centre, tall, wide, want=4, most=60):
    """同じ所を写した組が何千もあるときに、どこも want 組ずつ覆うように選ぶ"""
    side = np.linspace(-0.98, 0.98, 24)
    lat, lon = np.meshgrid(centre[0] + tall * side, centre[1] + wide * side, indexing='ij')
    boxes = [b for *_, b in items]
    covers = np.stack([(lat > b['ymin']) & (lat < b['ymax']) & (np.abs((lon - (b['xmin'] + b['xmax']) / 2 + 540) % 360 - 180) < (b['xmax'] - b['xmin']) / 2) for b in boxes]).reshape(len(items), -1)
    left, out = np.full(covers.shape[1], want), []
    while len(out) < most:
        gain = (covers * np.maximum(left, 0)).sum(1)
        i = int(np.argmax(gain))
        if gain[i] == 0:
            break
        out.append(items[i])
        left -= covers[i]
        covers[i] = False
    return out


def globe(body, centre, half, count, name=None):
    """宇宙から見た地図(public/planets)の、その範囲の色。線形"""
    a = np.asarray(Image.open(os.path.join(GLOBES, (name or body) + '.webp')).convert('RGB'), np.float32) / 255
    a = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
    lat, lon = grid(centre, body, half * 1000, count)
    at = [(90 - lat) / 180 * a.shape[0] - 0.5, (lon + 180) / 360 * a.shape[1] - 0.5]
    a = np.concatenate([a[:, -4:], a, a[:, :4]], 1)
    return np.stack([map_coordinates(a[..., i], [at[0], at[1] + 4], order=1, mode='nearest') for i in range(3)], -1)


def bright(rgb):
    return rgb @ np.array([0.2126, 0.7152, 0.0722], np.float32)


def tuned(photos, site, reach):
    """reach (m) より広い範囲の明るさを、宇宙から見た地図に合わせる。狭い正方形では、すぐ外側と同じ比を使う"""
    out, gain, span = [], None, None
    for photo, (half, count, _) in zip(photos, site['levels']):
        if half >= 100:
            step = 2000 * half / count
            goal, whole = bright(globe(site['body'], site['centre'], half, count)), np.ones(photo.shape, np.float32)
            gain, span = blur(goal, whole, reach, step) / blur(photo, whole, reach, step), half
            out.append(photo * gain)
        else:
            out.append(photo * inside(gain, span, half, count))
    return out


# ---- 火星 ----

def ctx(centre, half, count):
    """MRO の CTX の写真をつなげた地図。北緯30度から南緯30度までを、16枚に分けてある"""
    lat, lon = grid(centre, 'mars', half * 1000, 9)
    sheets = {(9 if la >= 0 else 17) - 1 + int((lo + 180) // 45) for la, lo in zip(lat.ravel(), lon.ravel()) if abs(la) < 30}
    grain = '6mpp' if 2000 * half / count < 60 else '100mpp'
    parts = [look(CTX.format(grain, i), centre, 'mars', half * 1000, count) for i in sorted(sheets)]
    known = np.maximum.reduce([k for _, k in parts])
    value = sum(v * k for v, k in parts) / np.maximum(sum(k for _, k in parts), 1e-6)
    return np.maximum(fill(value, known) - CTX_BLACK, 0.2)


def mars_photo(site, name):
    centre, levels = site['centre'], site['levels']
    there = shifted(centre, 'mars', site.get('off', (0, 0)))
    out = tuned([ctx(there, half, count) for half, count, _ in levels], site, 12000)
    fine = {'jezero': USGS + 'mars2020_trn/HiRISE/JEZ_hirise_soc_007_orthoMosaic_25cm_Ortho_blend120.tif',
            'gale': USGS + 'Mars/MSL/MSL_Gale_Orthophoto_Mosaic_25cm_v3.tif'}.get(name)
    if fine:  # HiRISE の写真を、いちばん内側に重ねる
        half, count, _ = levels[-1]
        step = 2000 * half / count
        def ready(value, known, under):  # 見やすく調整してある写真なので、15〜150 mの広さでの明暗の強さを、CTX に合わせる
            known = known * (value > 3)
            mask = known > 0.99
            swing, goal = ((blur(a, mask, 15, step) - blur(a, mask, 150, step))[mask].std() / a[mask].mean() for a in (value, under))
            middle = value[mask].mean()
            return np.maximum(middle + (value - middle) * goal / swing, 0.05 * middle), known
        out[-1] = lay(out[-1], [(fine, centre, 'mars', half * 1000, count)], step, 260, 120, True, ready)
    return out


def matched(site, items, half=32, count=2048, least=0.4):
    """標高の部分図を、1枚ずつ写真の地図と重ねて、横のずれを直す。陰影と写真の相関が least に届かないものは除く"""
    centre, step = site['centre'], 2000 * half / count
    photo, azimuth, reach = ctx(centre, half, count), np.radians(site['sun'][0]), 14

    def ready(a, share):  # 升目の1〜8倍の大きさの模様だけを比べる
        a = gaussian_filter(a, 1) - gaussian_filter(a, 8)
        a = np.clip(a, *np.percentile(a[share > 0.5], [1, 99]))
        a = (a - (a * share).sum() / share.sum()) * share
        return a / np.sqrt((a ** 2).sum())

    def top(q, i):  # 両どなりの値から、山の頂点を細かく求める
        return i + (0.5 * (q[i - 1] - q[i + 1]) / (q[i - 1] - 2 * q[i] + q[i + 1]) if 0 < i < len(q) - 1 else 0)

    def one(item):
        try:
            value, known, (r, c) = look(item[1][0], centre, 'mars', half * 1000, count, cut=True)
        except Exception:  # 読めない品目は、飛ばす
            return None
        mask = known > 0.99
        share = np.clip(distance_transform_edt(np.pad(mask, 1))[1:-1, 1:-1] / 30, 0, 1)
        if (share > 0.5).sum() < 10000:
            return None
        south, east = np.gradient(np.where(mask, value, 0).astype(np.float64), step)
        shade = np.where(share > 0.2, south * np.cos(azimuth) - east * np.sin(azimuth), 0)
        under = photo[r:r + value.shape[0], c:c + value.shape[1]].astype(np.float64)
        size = [2 * n for n in mask.shape]
        match = np.fft.irfft2(np.fft.rfft2(ready(under, share), size) * np.conj(np.fft.rfft2(ready(shade, share), size)), size)
        match = np.roll(match, (reach, reach), (0, 1))[:2 * reach + 1, :2 * reach + 1]
        down, right = np.unravel_index(np.argmax(match), match.shape)
        off = (top(match[down], right) - reach) * step, (top(match[:, right], down) - reach) * step
        print(f'   {item[0]} 写真は東へ {off[0]:.0f} m、南へ {off[1]:.0f} m(相関 {match[down, right]:.2f})', flush=True)
        return (item[1][0], shifted(centre, 'mars', (-off[0], -off[1]))) if match[down, right] >= least else None

    with ThreadPoolExecutor(4) as pool:
        return [got for got in pool.map(one, items) if got]


def mars_height(site, name):
    centre, levels = site['centre'], site['levels']
    sheets = matched(site, stac(CTX_DTM, centre, 32, 'mars', ['geoid_adjusted_dem/dtm'])) if site.get('match') else None
    out = []
    for half, _, count in levels:
        step = 2000 * half / count
        base, _ = look(HRSC, centre, 'mars', half * 1000, count, 3 if step < 150 else 1)
        if half <= 40:
            parts = sheets or [(urls[0], centre) for _, urls, _ in stac(CTX_DTM, centre, half, 'mars', ['geoid_adjusted_dem/dtm'])]
            jobs = [(url, there, 'mars', half * 1000, count, 3 if step < 40 else 1) for url, there in parts]
            base = lay(base, jobs, step, 2500, 900, ready=clean(step))
        fine = {'jezero': USGS + 'mars2020_trn/HiRISE/JEZ_hirise_soc_006_DTM_MOLAtopography_DeltaGeoid_1m_Eqc_latTs0_lon0_blend40.tif',
                'gale': USGS + 'Mars/MSL/MSL_Gale_DEM_Mosaic_1m_v3.tif'}.get(name)
        if fine and half <= 8:
            base = lay(base, [(fine, centre, 'mars', half * 1000, count)], step, 1500, 300)
        out.append(base)
    return out


def clean(step, grain=20):
    """ステレオ写真から作った標高の、飛び離れた値と、誤差の大きい穴の縁を除く。grain は、元の標高の間隔(m)"""
    def ready(value, known, under):
        mask = known > 0.99
        gap = value - under
        mask &= np.abs(gap - blur(gap, mask, 700, step)) < 160
        rough = blur(np.abs(gap - blur(gap, mask, 2 * step, step)), mask, 4 * step, step)
        mask &= rough < 12 + 0.25 * step
        near = blur(gap, mask, 4 * grain, step)
        mask &= np.abs(gap - near) < 8 + 0.4 * grain + 2 * blur(np.abs(gap - near), mask, 10 * grain, step)
        return value, (reach_in(mask, step) > max(step, 2.5 * grain)).astype(np.float32)
    return ready


# ---- 月 ----

def slopes(h, step):
    """東向きと北向きの勾配"""
    down, east = np.gradient(h, step)
    return east, -down


def shade(h, step, sun, radius, soft=0.27, outer=()):
    """標高から、日ざしの当たり方を求める。山の影も入れる。北が上。
    outer は、中心が同じでもっと広い標高の (配列, 間隔)。遠くの山が落とす影に使う"""
    az, el = np.radians(sun)
    east, north = slopes(h, step)
    flat = 1 / np.sqrt(1 + east ** 2 + north ** 2)
    facing = (np.sin(el) - np.cos(el) * (east * np.sin(az) + north * np.cos(az))) * flat
    # 月の土は、斜めからの光でも明るく見える(ロンメル・ゼーリガーの式とランバートの式の間)
    light = np.maximum(facing, 0)
    light = 0.55 * 2 * light / np.maximum(light + flat, 1e-3) + 0.45 * light
    # 日ざしの来るほうへ順にたどり、いちばん高く見える角度を求める。影は、間引いた点で求めてから広げる
    n = h.shape[0]
    thin = max(1, n // 1024)
    side = (np.arange(0, n, thin) - (n - 1) / 2) * step
    y, x = np.meshgrid(side, side, indexing='ij')
    low = h[::thin, ::thin]
    rise = np.full(low.shape, -9.0, np.float32)
    layers = [(h, step), *outer]
    top = max(float(a.max()) for a, _ in layers) - float(h.min())
    far = step
    while far < 2.2 * layers[-1][0].shape[0] * layers[-1][1] and (top - far ** 2 / (2 * radius)) / far > np.tan(el - np.radians(soft)):
        px, py = x + np.sin(az) * far, y - np.cos(az) * far
        seen, left = np.full(low.shape, -1e5, np.float32), np.ones(low.shape, bool)
        for a, size in layers:
            edge = (a.shape[0] / 2 - 1) * size
            here = left & (np.abs(px) < edge) & (np.abs(py) < edge)
            if here.any():
                middle = (a.shape[0] - 1) / 2
                seen[here] = map_coordinates(a, [py[here] / size + middle, px[here] / size + middle], order=1, mode='nearest')
                left &= ~here
        rise = np.maximum(rise, (seen - low - far ** 2 / (2 * radius)) / far)
        far += max(step, 0.04 * far)
    lit = smooth((np.degrees(el - np.arctan(rise)) + soft) / (2 * soft)).astype(np.float32)
    if thin > 1:
        at = np.arange(n) / thin
        lit = map_coordinates(lit, np.meshgrid(at, at, indexing='ij'), order=1, mode='nearest')
    return (light * lit).astype(np.float32)


def moon_photo(site, name, heights):
    if name == 'shackleton':
        return pole_photo(site)
    centre, levels = site['centre'], site['levels']
    out = []
    for (half, count, _), h in zip(levels, heights):
        step = 2000 * half / count
        value, known = look(WAC, shifted(centre, 'moon', WAC_OFF), 'moon', half * 1000, count, 3 if step < 60 else 1)
        value = np.maximum(fill(value, known), 0.5)
        if step < 60:  # この地図の画素(100m)より細かい起伏は、標高から求めた光で補う
            here = shade(zoom_to(h, count), step, site['wide'], RADIUS['moon']) + 0.02
            value = value * np.clip(here / blur(here, np.ones_like(here), 130, step), 0.3, 2.4)
        if half <= 40 and 'orbits' in site:
            items = [i for i in stac(KAGUYA, centre, half, 'moon', ['orthoimage_left', 'orthoimage_right']) if i[0].split('_')[2][:5] in site['orbits']]
            jobs = [(u, centre, 'moon', half * 1000, count) for _, pair, _ in items for u in pair]
            value = lay(value, jobs, step, 2600, 500, True, seen(0))
        if name == 'apollo17' and half <= 6:
            value = lay(value, [(USGS + 'Apollo17/APOLLO17_ORTHOMOSAIC_50CM.TIFF', centre, 'moon', half * 1000, count)], step, 900, 250, True, trimmed(step, seen(1, 24)))
        out.append(value)
    return tuned(out, site, 30000)


def seen(least, black=0):
    """写真の、値が least より大きい所だけを使う。black は、光のない所の値"""
    return lambda value, known, under: (np.maximum(value - black, 1), known * (value > least))


def trimmed(step, ready=None, metres=90):
    """範囲の縁の、乱れた所を切り落とす"""
    def cut(value, known, under):
        value, known = ready(value, known, under) if ready else (value, known)
        whole = closed(known > 0.99, 60, step)
        return value, known * (reach_in(whole, step) > metres)
    return cut


def zoom_to(a, count):
    return a if a.shape[0] == count else inside(a, 1, 1, count)


def moon_height(site, name):
    centre, levels = site['centre'], site['levels']
    out = []
    for half, _, count in levels:
        step = 2000 * half / count
        order = 3 if step < 100 else 1
        if name == 'shackleton':
            out.append(pole_height(centre, half, count))
            continue
        base, known = look(SLDEM, centre, 'moon', half * 1000, count, order)
        if known.min() < 0.99:
            other, _ = look(LOLA, centre, 'moon', half * 1000, count, order)
            share = smooth(blur(known, np.ones_like(known), 3 * step, step) * 2 - 1)
            base = base * share + other * (1 - share)
        if half <= 10 and name != 'apollo17':
            items = [i for i in stac(KAGUYA_DTM, centre, half, 'moon', ['dtm']) if i[2] < 36]
            jobs = [(urls[0], centre, 'moon', half * 1000, count, 3) for _, urls, _ in items]
            base = lay(base, jobs, step, 1500, 500, ready=clean(step))
        if name == 'apollo17' and half <= 6:
            base = lay(base, [(USGS + 'Apollo17/APOLLO17_DTM_150CM.TIFF', centre, 'moon', half * 1000, count)], step, 1200, 300, ready=trimmed(step))
        out.append(base)
    return out


def pole_height(centre, half, count):
    """南極のまわりの標高。南緯87度より南は5 m間隔、その外は118 m間隔のもの"""
    near = POLE + 'ldem_87s_5mpp_cog.tif', centre, 'moon', half * 1000, count
    if half < 60:
        return look(*near)[0]
    wide, _ = look(LOLA, centre, 'moon', half * 1000, count)
    return lay(wide, [near], 2000 * half / count, 6000, 3000) if half < 200 else wide


def pole_photo(site):
    """南極は、日ざしがほとんど真横から来て、写真では見えない所が多い。標高から光を求める。影の中は、見えるように薄く照らす"""
    out = []
    fine = [(pole_height(site['centre'], half, count), 2000 * half / count) for half, count, _ in site['levels']]
    for i, (h, step) in enumerate(fine):
        lit = shade(h, step, site['sun'], RADIUS['moon'], outer=fine[:i][::-1])
        east, north = slopes(h, step)
        az = np.radians(site['sun'][0] + 40)
        glow = 0.03 * (1 + np.clip(-1.3 * (east * np.sin(az) + north * np.cos(az)), -0.85, 1.6)) / np.sqrt(1 + east ** 2 + north ** 2)
        out.append((0.6 * (lit + glow)).astype(np.float32))
    return out


# ---- 水星と金星 ----

def mercury_photo(site, name):
    out, centre = [], shifted(site['centre'], 'mercury', site.get('off', (0, 0)))
    for half, count, _ in site['levels']:
        step = 2000 * half / count
        value, known = look(site.get('map', MDIS), centre, 'mercury', half * 1000, count, 3 if step < 150 else 1)
        out.append(np.maximum(fill(value, known), 1))
    return tuned(out, site, 45000)


def venus_photo(site, name):
    """探査機マゼランのレーダーが写した絵。左から照らしたものを主に、欠けた所を右から照らしたもので補う"""
    out = []
    for half, count, _ in site['levels']:
        step = 2000 * half / count
        wide = bright(globe('venus', site['centre'], half, count, 'venus-radar'))
        value = np.maximum(wide, 1e-3) ** (1 / 2.2) * 128
        urls = [USGS + 'Venus_Magellan_C3-MDIR_Global_Mosaic_2025m.tif']
        if step < 900:
            urls += [RADAR.format(side, '225m' if step > 180 else '75m_jpeg') for side in ('Right', 'Left')]
        for url in urls:
            value = lay(value, [(url, site['centre'], 'venus', half * 1000, count)], step, 45000, 6 * max(step, 200), True, seen(8))
        out.append((value / 128) ** 2.2)
    return out


def plain_height(site, name):
    source, base = {'mercury': (MERCURY, 0), 'venus': (MAGELLAN, VENUS_BASE)}[site['body']]
    return [fill(*look(source, site['centre'], site['body'], half * 1000, count, 3)) - base for half, _, count in site['levels']]


# ---- 書き出し ----

def pack(a):
    """16ビットの整数の配列を、左・上との差にして、バイトを分ける"""
    d = a.astype(np.int32)
    d[:, 1:] -= a[:, :-1].astype(np.int32)
    e = d.copy()
    e[1:] -= d[:-1]
    e = ((e << 1) ^ (e >> 31)).astype(np.uint32) & 0xffff  # 正負を交互に並べ、小さい数にする
    return (e & 255).astype(np.uint8).tobytes() + (e >> 8).astype(np.uint8).tobytes()


def build(name, out):
    site = PLACES[name]
    body, centre, levels = site['body'], site['centre'], site['levels']
    heights = {'mars': mars_height, 'moon': moon_height}.get(body, plain_height)(site, name)
    for i in range(len(levels) - 1, 0, -1):
        heights[i - 1] = nest(heights[i - 1], heights[i], levels[i - 1][0], levels[i][0])
    if body == 'moon':
        photos = moon_photo(site, name, heights)
    else:
        photos = {'mars': mars_photo, 'mercury': mercury_photo, 'venus': venus_photo}[body](site, name)
    for i in range(len(levels) - 1, 0, -1):
        photos[i - 1] = nest(photos[i - 1], photos[i], levels[i - 1][0], levels[i][0])
    folder = os.path.join(out, name)
    os.makedirs(folder, exist_ok=True)
    top = max(float(np.percentile(p, 99.7)) for p in photos) * 1.06
    packed, rows = [], []
    for i, ((half, count, points), h, photo) in enumerate(zip(levels, heights, photos)):
        step = 2000 * half / points
        base = float(np.floor(h.min()))
        unit = max(2.0 ** np.round(np.log2(step / 64)), 2.0 ** np.ceil(np.log2((h.max() - base) / 65000)))
        packed.append(pack(np.round((h - base) / unit).astype(np.uint16)))
        Image.fromarray((np.clip(photo / top, 0, 1) ** (1 / 2.2) * 255 + 0.5).astype(np.uint8)).convert('RGB').save(
            os.path.join(folder, f'{i}.webp'), quality=site.get('quality', 78), method=6)
        rows.append(dict(half=half, photo=count, points=points, unit=float(unit), base=base))
    squeeze = zlib.compressobj(9, zlib.DEFLATED, -15)
    data = squeeze.compress(b''.join(packed)) + squeeze.flush()
    with open(os.path.join(folder, 'height.bin'), 'wb') as f:
        f.write(data)
    if body != 'venus':  # 色合い。明るさを除いた、赤・緑・青の割合
        tints = []
        for half, _, _ in levels:
            rgb = globe(body, centre, half, 64)
            tints.append(rgb / np.maximum(bright(rgb)[..., None], 1e-4))
        tint = np.concatenate(tints, 0)
        Image.fromarray((np.clip(tint / 3, 0, 1) * 255 + 0.5).astype(np.uint8)).save(os.path.join(folder, 'tint.webp'), quality=95, method=6)
    with open(os.path.join(folder, 'site.json'), 'w') as f:
        json.dump(dict(body=body, centre=centre, sun=site['sun'], top=round(top, 5), mean=round(float(np.mean([p.mean() for p in photos]) / top), 4), levels=rows), f)
    size = {f: os.path.getsize(os.path.join(folder, f)) // 1000 for f in sorted(os.listdir(folder))}
    print(name, sum(size.values()), 'KB', size, '標高', round(float(heights[0].min())), round(float(heights[0].max())), flush=True)
    return heights, photos


if __name__ == '__main__':
    for name in sys.argv[2:] or PLACES:
        build(name, sys.argv[1])
