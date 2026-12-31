"""波長ごとの反射の割合から、目で見た色を求める。

目の感度は CIE 1931(2度視野)、日の光は ASTM G173 の大気の外の値。白い物が白に見えるように順応を直し、
sRGB の3原色の量(線形)にする。

  pip install colour-science pvlib
"""
import colour
import numpy as np
import pvlib

WAVES = np.arange(380.0, 781.0, 1.0)
_sun = pvlib.spectrum.get_reference_spectra()['extraterrestrial']
SUN = np.interp(np.arange(280.0, 1001.0), _sun.index.values, _sun.values)  # W/m2/nm、太陽から1天文単位の所
_eye = colour.MSDS_CMFS['CIE 1931 2 Degree Standard Observer']
EYE = np.stack([np.interp(WAVES, _eye.wavelengths, _eye.values[:, i]) for i in range(3)], 1)
TO_SRGB = np.array([[3.2404542, -1.5371385, -0.4985314], [-0.9692660, 1.8760108, 0.0415560], [0.0556434, -0.2040259, 1.0572252]])
BRADFORD = np.array([[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]])
D65 = np.array([0.95047, 1.0, 1.08883])


def sunlight(centre, width):
    """中心 centre、幅 width(nm)のフィルターを通る日の光の強さ。erg/s/cm2/Å(=W/m2/nm の100倍)"""
    waves = np.linspace(centre - width / 2, centre + width / 2, 41)
    return float(np.interp(waves, np.arange(280.0, 1001.0), SUN).mean() * 100)


def matrix(nodes):
    """波長 nodes(nm)での反射の割合から、sRGB(線形)への行列。間は直線でつなぎ、外は端の値のまま"""
    nodes = np.asarray(nodes, float)
    shape = np.stack([np.interp(WAVES, nodes, np.eye(len(nodes))[i]) for i in range(len(nodes))], 1)
    lit = EYE * np.interp(WAVES, np.arange(280.0, 1001.0), SUN)[:, None]
    white = lit.sum(0)
    seen = lit.T @ shape / white[1]
    adapt = np.linalg.inv(BRADFORD) @ np.diag((BRADFORD @ D65) / (BRADFORD @ (white / white[1]))) @ BRADFORD
    return TO_SRGB @ adapt @ seen


# 円盤全体の幾何アルベド B(436nm)・V(549nm)・Rc(641nm)・Ic(798nm)。Mallama, Krobusek & Pavlov (2017) の表7
ALBEDO = {
    'mercury': (0.105, 0.142, 0.158, 0.180),
    'venus': (0.658, 0.689, 0.658, 0.640),
    'earth': (0.512, 0.434, 0.392, 0.396),
    'mars': (0.088, 0.170, 0.250, 0.285),
    'jupiter': (0.443, 0.538, 0.513, 0.389),
    'saturn': (0.339, 0.499, 0.646, 0.543),
    'uranus': (0.561, 0.488, 0.264, 0.089),
    'neptune': (0.562, 0.442, 0.226, 0.072),
}
BANDS = (436, 549, 641, 798)


def disc(name):
    """円盤全体の色(sRGB、線形)"""
    return matrix(BANDS) @ np.array(ALBEDO[name])


def encode(linear):
    """線形の sRGB を、画像に入れる 0〜1 の値へ"""
    x = np.clip(linear, 0, 1)
    return np.where(x <= 0.0031308, 12.92 * x, 1.055 * x ** (1 / 2.4) - 0.055)


if __name__ == '__main__':
    for name in ALBEDO:
        rgb = disc(name)
        print(f'{name:8s}', rgb.round(3), (encode(rgb / rgb.max() * 0.8) * 255).round().astype(int))
