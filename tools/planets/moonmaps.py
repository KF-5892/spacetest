"""衛星の地図と標高を作る。

  python moonmaps.py <出力先> [io europa …]

元の地図は、USGS が公開している探査機の全球の地図(remote.USGS)。先に取り寄せてあれば、PLANET_SOURCE に置き場所を書く。
左の端の経度は、大きなクレーターの位置が地名集と重なることで確かめた。見出しの経度が、実際と違う地図もある(レアとエンケラドス)。
  - 白黒の地図は、明るさの違いだけを使い、円盤全体の色を一様に付ける
  - イオの色の地図は、色の違いが大きく引き伸ばしてあるので、見た目の色では縮める。元に近い色は「色を強調」に入れる
  - 明るさは、反射の割合の違いが、惑星と同じ尺度で見えるようにする(SHINE を src/world/mapped.ts に書き写す)
"""
import sys
import zipfile
from io import BytesIO

import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates

import eye
from remote import USGS, Map, cached, fetch
from rocks import AREA, LAT, LEVEL, TALL, WIDE, heights, mean, patch, save, soften

Image.MAX_IMAGE_PIXELS = None

# 元の地図と、左の端の経度(東経)
SOURCES = {
    'phobos': ('Phobos_Viking_Mosaic_40ppd_DLRcontrol.tif', -180),  # マーズ・エクスプレスの地図は、広い影が写り込んでいる
    'phobos-dem': ('Phobos_ME_HRSC_DEM_Global_2ppd.tif', -180),
    'io': ('Io_GalileoSSI-Voyager_Global_Mosaic_ClrMerge_1km.tif', -180),
    'europa': ('Europa_Voyager_GalileoSSI_global_mosaic_500m.tif', 0),
    'ganymede': ('Ganymede_Voyager_GalileoSSI_global_mosaic_1km.tif', 0),
    'callisto': ('Callisto_Voyager_GalileoSSI_global_mosaic_1km.tif', 0),
    'mimas': ('Mimas/Cassini_DLR_Mimas.zip', -180),
    'enceladus': ('Enceladus_Cassini_mosaic_global_110m.tif', -180),
    'enceladus-dem': ('Enceladus/enceladus_cassini_iss_shapemodel_bland_2019/enceladus_2019pm_topography.tif', 0),
    'tethys': ('Tethys_Cassini_mosaic_global_293m.tif', -180),
    'dione': ('Dione_Cassini_Voyager_mosaic_global_154m.tif', -180),
    'rhea': ('Rhea_Cassini_Voyager_mosaic_global_417m.tif', -180),
    'titan': ('Titan_ISS_P19658_Mosaic_Global_4km.tif', 0),
    'iapetus': ('Iapetus_Cassini_Voyager_mosaic_global_783m.tif', -180),
    'triton': ('Triton_Voyager2_ClrMosaic_GlobalFill_600m.tif', -180),
}

# 360度×180度にぴったり合っていない地図の、西の端・幅・北の端・高さと、値が乱れていて使わない東西の端の幅(度)。
# フォボスの標高は、1画素 100 m の 699×349 で、1度は 193.73 m。東西の端の2〜3列は、隣と 300 m ほど食い違う
FRAMES = {'phobos-dem': (-180.145, 360.805, 90, 180.144, 1.2)}

# 円盤全体の、波長(nm)ごとの反射の割合
#   木星の衛星: Mayorga ほか(2020)の表5、土星の衛星: Filacchione ほか(2022)の a0(太陽を背にしたときの急な増光を除いた値)、
#   フォボス: Fornasier ほか(2024)の表1、トリトン: Nelson ほか(1990)の要旨。
#   ダイモスはフォボスと同じとし、天王星の衛星は、ほぼ灰色なので、波長によらない値とする
SPECTRA = {
    'phobos': ((444, 538, 748), (0.0714, 0.0816, 0.0835)),
    'deimos': ((444, 538, 748), (0.0714, 0.0816, 0.0835)),
    'io': ((420, 569, 647, 752), (0.341, 0.621, 0.670, 0.757)),
    'europa': ((420, 569, 647, 752), (0.554, 0.661, 0.671, 0.742)),
    'ganymede': ((420, 569, 647, 752), (0.370, 0.428, 0.433, 0.451)),
    'callisto': ((420, 569, 647), (0.149, 0.183, 0.183)),
    'mimas': ((402, 453, 506, 549, 599, 651, 702), (0.632, 0.660, 0.659, 0.650, 0.635, 0.659, 0.637)),
    'enceladus': ((402, 453, 506, 549, 599, 651, 702), (0.868, 0.899, 0.910, 0.888, 0.886, 0.876, 0.847)),
    'tethys': ((402, 453, 506, 549, 599, 651, 702), (0.690, 0.747, 0.735, 0.736, 0.767, 0.752, 0.715)),
    'dione': ((402, 453, 506, 549, 599, 651, 702), (0.601, 0.638, 0.650, 0.649, 0.642, 0.646, 0.618)),
    'rhea': ((402, 453, 506, 549, 599, 651, 702), (0.540, 0.598, 0.595, 0.596, 0.610, 0.606, 0.612)),
    'miranda': ((400, 700), (0.27, 0.27)), 'ariel': ((400, 700), (0.34, 0.34)), 'umbriel': ((400, 700), (0.18, 0.18)),
    'titania': ((400, 700), (0.27, 0.27)), 'oberon': ((400, 700), (0.24, 0.24)),
    'triton': ((410, 560, 750), (0.68, 0.81, 0.75)),
}


def disc(name):
    """円盤全体の色(sRGB、線形)。値は反射の割合"""
    nodes, share = SPECTRA[name]
    return eye.matrix(nodes) @ np.array(share)


def straighten(a, frame):
    """360度×180度にぴったり合っていない地図を、合わせ直す"""
    west, wide, north, tall, _ = frame
    x = ((np.arange(WIDE) + 0.5) / WIDE * 360 - 180 - west) / wide * WIDE - 0.5
    y = (north - 90 + (np.arange(TALL) + 0.5) / TALL * 180) / tall * TALL - 0.5
    return map_coordinates(a[..., 0], np.meshgrid(y, x, indexing='ij'), order=1, mode='nearest')[..., None]


def load(name, most=4):
    """地図を 4096×2048 に縮め、左の端を西経180度にそろえる。戻り値は、値と、値のあった割合"""
    def make():
        file, left = SOURCES[name]
        if file.endswith('.zip'):  # ミマスだけは、圧縮した書庫に入っている
            archive = zipfile.ZipFile(BytesIO(fetch(USGS + file)))
            picture = Image.open(BytesIO(archive.read('Cassini_DLR/MI_170630_DLR_basemap_degrees.tif')))
            value = np.asarray(picture.resize((WIDE, TALL), Image.BOX), np.float32)[..., None]
            known = (value > 0).astype(np.float32)
        else:
            value, known = Map(USGS + file).shrink(WIDE, TALL, most)
            if name in FRAMES:
                value, known = (straighten(a, FRAMES[name]) for a in (value, known))
                edge = round(FRAMES[name][-1] / 360 * WIDE)
                known[:, :edge] = known[:, -edge:] = 0
        turn = round((left + 180) / 360 * WIDE)
        return {'value': np.roll(value, turn, 1), 'known': np.roll(known, turn, 1)}
    data = cached(name, make)
    return data['value'], data['known']


def grey(name, spread=None, holes=0.5):
    """白黒の地図。平均を1にする。spread を渡すと、明暗の幅(対数での標準偏差)をその値にそろえる"""
    value, known = load(name)
    light = patch(value[..., 0], known[..., 0] * (value[..., 0] > holes))
    light = np.maximum(light / mean(light), 0.02)
    if spread:
        middle = np.log(light[np.abs(LAT) < 60])
        light = light ** (spread / middle.std())
    return light / mean(light)


def colour(name):
    """色の地図を、線形の値で"""
    value, known = load(name)
    good = known.min(2) * (value[..., :3].max(2) > 2)
    linear = (np.clip(value[..., :3], 0, 255) / 255) ** 2.2
    return np.stack([patch(linear[..., i], good) for i in range(3)], -1), good


def paint(light, name):
    """明るさの地図に、円盤全体の色を付ける。いちばん明るい原色の平均を1にする"""
    tone = disc(name)
    return light[..., None] * (tone / tone.max()).astype(np.float32)


def dull(rgb, name, keep):
    """色合いの違いを、対数で keep 倍に縮め、平均の色を、円盤全体の色に合わせる"""
    light = rgb @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    tint = (rgb / np.maximum(light, 1e-3)[..., None]).clip(0.02, 8) ** keep
    out = light[..., None] * tint
    tone = disc(name)
    return out * (tone / tone.max() / np.array([mean(out[..., i]) for i in range(3)])).astype(np.float32)


def phobos():
    return {'': paint(grey('phobos', 0.3), 'phobos')}


def io():
    rgb, _ = colour('io')
    return {'': dull(rgb, 'io', 0.4), '-strong': rgb / mean(rgb.max(2)) * 0.8}


def europa():
    return {'': paint(grey('europa'), 'europa')}


def ganymede():
    return {'': paint(grey('ganymede'), 'ganymede')}


def callisto():
    return {'': paint(grey('callisto'), 'callisto')}


def ice(name, spread):
    """土星の氷の衛星。元の地図は、広い範囲の明るさの違いを取り除き、地形の陰影を強めてあるので、陰影を弱める"""
    return {'': paint(grey(name, spread), name)}


def iapetus():
    """進む側の暗い面と、後ろの側の明るい面の違いを、反射の割合 0.04 と 0.55 に戻す(元の地図では、差が縮めてある)"""
    light = grey('iapetus')
    wide = soften(light, 0.25)
    low, high = np.percentile(wide[np.abs(LAT) < 60], (12, 80))
    share = (wide - low) / (high - low)
    # 斜面の陰影を、表面の明暗と取り違えないよう、まわりの5度ほどの明暗に寄せる
    around = np.clip((soften(light, 5) - low) / (high - low), 0, 1)
    share = np.clip(share + 0.8 * (around - 0.5), 0, 1)
    share = share * share * (3 - 2 * share)
    detail = (light / np.maximum(soften(light, 3), 0.02)) ** 0.5
    # 色は、0.55μm より短い側と長い側での傾き(1μmあたり)から。暗い面 0.9・0.5、明るい面 0.85・0.12(Filacchione ほか 2012)
    nodes = (450, 550, 650)
    dark, bright = (eye.matrix(nodes) @ np.array([1 - 0.1 * short, 1, 1 + 0.1 * long]) for short, long in ((0.9, 0.5), (0.85, 0.12)))
    tone = (0.04 * (1 - share))[..., None] * dark + (0.55 * share)[..., None] * bright
    rgb = (tone * detail[..., None]).astype(np.float32)
    now = np.array([mean(rgb[..., i]) for i in range(3)])
    SPECTRA['iapetus'] = ((400, 700), (float(now.max()),) * 2)
    return {'': rgb / now.max()}


def titan():
    return {'-infra': np.repeat(grey('titan')[..., None], 3, 2)}


def triton():
    """北は夜で写っていない。見たことがない所だと分かるよう、模様のない灰色にする"""
    rgb, good = colour('triton')
    share = np.clip(soften((good > 0.6).astype(np.float32), 0.35) * 2 - 1, 0, 1)[..., None]  # 写っている所の、縁のすぐ内側まで
    light = rgb @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    level = float((light * AREA * share[..., 0]).sum() / (AREA * share[..., 0]).sum())
    # 元の地図は、紫外線なども使った色で、明暗も引き伸ばしてある。見た目の色には明るさだけを使い、違いを平方根で縮める
    soft = np.sqrt(np.maximum(light, 1e-3) / level) * share[..., 0] + 0.8 * (1 - share[..., 0])
    return {'': paint(soft / mean(soft), 'triton'), '-strong': rgb / level * 0.8 * share + 0.5 * (1 - share)}


def height(folder, name):
    """標高(m)。フォボスは半径11.1 kmの球から、エンケラドスは形に合わせた楕円体からの高さ。どちらも元が粗いので、0.5度ほどにならす"""
    value, known = load(name + '-dem')
    lift = patch(value[..., 0], known[..., 0])
    lift = soften(lift, 0.35)
    print(name, '標高(m)', [round(float(x)) for x in (lift.min(), np.median(lift), lift.max())], flush=True)
    heights(folder, name, lift, step=STEP[name])


STEP = {'phobos': 5, 'enceladus': 10}  # 標高の刻み(m)。升目が細かい小さな天体では、20 m では斜面が段々に見える
QUALITY = {'phobos': 82, 'io': 80, 'titan': 80, 'triton': 80}
SPREAD = {'mimas': 0.2, 'enceladus': 0.16, 'tethys': 0.15, 'dione': 0.15, 'rhea': 0.15}

if __name__ == '__main__':
    folder = sys.argv[1]
    for name in sys.argv[2:] or [key for key in SOURCES if '-' not in key]:
        layers = ice(name, SPREAD[name]) if name in SPREAD else globals()[name]()
        for tag, linear in layers.items():
            save(folder, name + tag, (eye.encode(linear * LEVEL) * 255).round().astype(np.uint8), QUALITY.get(name, 78))
        if name + '-dem' in SOURCES:
            height(folder, name)
        tone = disc(name) if name in SPECTRA else None
        print(name, '円盤全体の色', None if tone is None else tone.round(3), flush=True)
