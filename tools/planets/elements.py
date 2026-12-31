"""惑星の軌道の要素を、JPL の天体暦 DE421 に合わせて求め、src/sky/elements.ts を書き出す。

  python elements.py ../../src/sky/elements.ts

楕円軌道の6つの要素と、その100年あたりの変化(計12個)を、1950〜2050年の位置に最小二乗法で合わせる。
月は、天文暦の略算式(経度・緯度・距離の主な項)の係数を、同じように合わせる。
質量は、DE421 の定数(GM)から求める。
"""
import sys

import numpy as np
from scipy.optimize import least_squares

import orbits as o

TILT = np.radians(23.4392911)  # J2000 の黄道の傾き
TO_ECLIPTIC = np.array([[1, 0, 0], [0, np.cos(TILT), np.sin(TILT)], [0, -np.sin(TILT), np.cos(TILT)]])
NAMES = ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']
# 始めの値: a(天文単位) e i L ϖ Ω(度)と、L の100年あたりの変化
START = {
    'mercury': (0.387, 0.2056, 7.00, 252.25, 77.46, 48.33, 149472.67), 'venus': (0.723, 0.0068, 3.39, 181.98, 131.60, 76.68, 58517.82),
    'earth': (1.000, 0.0167, 0.01, 100.46, 102.94, 0.0, 35999.37), 'mars': (1.524, 0.0934, 1.85, -4.55, -23.94, 49.56, 19140.30),
    'jupiter': (5.203, 0.0484, 1.30, 34.40, 14.73, 100.47, 3034.75), 'saturn': (9.537, 0.0539, 2.49, 49.95, 92.60, 113.66, 1222.49),
    'uranus': (19.19, 0.0473, 0.77, 313.24, 170.95, 74.02, 428.48), 'neptune': (30.07, 0.0086, 1.77, -55.12, 44.96, 131.78, 218.46),
}


def place(p, T):
    """要素 p(a e i L ϖ Ω と、それぞれの変化)から、時刻 T(世紀)の位置(黄道座標、天文単位)"""
    a, e, i, L, w, N = (p[k] + p[k + 6] * T for k in range(6))
    i, N, w = np.radians(i), np.radians(N), np.radians(w)
    M = np.radians(L) - w
    E = M + e * np.sin(M)
    for _ in range(8):
        E = E - (E - e * np.sin(E) - M) / (1 - e * np.cos(E))
    x, y = a * (np.cos(E) - e), a * np.sqrt(1 - e * e) * np.sin(E)
    c, s = np.cos(w - N), np.sin(w - N)
    u, v = x * c - y * s, x * s + y * c
    return np.stack([u * np.cos(N) - v * np.cos(i) * np.sin(N), u * np.sin(N) + v * np.cos(i) * np.cos(N), v * np.sin(i)])


def truth(name, days):
    """DE421 での位置(黄道座標、天文単位)。地球は、地球と月の重心"""
    body = 'earthmoon' if name == 'earth' else name
    return TO_ECLIPTIC @ (o.ephemeris.position(body, days) - o.ephemeris.position('sun', days)) / o.AU


# 月の経度・緯度・距離を決める角度(度、1日あたり)と、項(係数の始めの値と、角度の組み合わせ)
ANGLES = np.array([[134.963, 13.064993], [357.529, 0.98560028], [93.272, 13.229350], [297.850, 12.190749], [218.316, 13.176396]])  # M' M F D L'
LON = [((1, 0, 0, 0), 6.289), ((-1, 0, 0, 2), 1.274), ((0, 0, 0, 2), 0.658), ((2, 0, 0, 0), 0.214), ((0, 1, 0, 0), -0.186), ((0, 0, 2, 0), -0.114),
       ((-2, 0, 0, 2), 0.059), ((-1, -1, 0, 2), 0.057), ((1, 0, 0, 2), 0.053), ((0, -1, 0, 2), 0.046), ((1, -1, 0, 0), 0.041), ((0, 0, 0, 1), -0.035), ((1, 1, 0, 0), -0.030)]
LAT = [((0, 0, 1, 0), 5.128), ((1, 0, 1, 0), 0.281), ((1, 0, -1, 0), 0.278), ((0, 0, -1, 2), 0.173), ((-1, 0, 1, 2), 0.055), ((-1, 0, -1, 2), 0.046)]
FAR = [((0, 0, 0, 0), 385001), ((1, 0, 0, 0), -20905), ((-1, 0, 0, 2), -3699), ((0, 0, 0, 2), -2956), ((2, 0, 0, 0), -570)]


def moon(days):
    d = days - o.J2000
    at = np.radians(ANGLES[:, :1] + ANGLES[:, 1:] * d)
    turn = lambda mix: sum(k * a for k, a in zip(mix, at[:4]))
    v = o.ephemeris.position('moon', days)
    v = TO_ECLIPTIC @ v
    r = np.linalg.norm(v, axis=0)
    # DE421 は J2000 の春分点が基準。略算式の平均経度は、その日の春分点が基準なので、歳差を引く
    lon = np.degrees(np.arctan2(v[1], v[0])) - (ANGLES[4, 0] + ANGLES[4, 1] * d - 1.396971 * d / 36525)
    lon = (lon + 180) % 360 - 180
    lat = np.degrees(np.arcsin(v[2] / r))
    out = []
    for terms, value, wave in ((LON, lon, np.sin), (LAT, lat, np.sin), (FAR, r, np.cos)):
        design = np.stack([wave(turn(mix)) if any(mix) else np.ones_like(d) for mix, _ in terms], 1)
        if value is lon:
            design = np.column_stack([design, np.ones_like(d), d / 36525])
        fit, *_ = np.linalg.lstsq(design, value, rcond=None)
        out.append((fit, value - design @ fit))
    return out


def main(path):
    days = np.arange(2433282.5, 2469807.5, 15.7)
    T = (days - o.J2000) / 36525
    recent = days > 2451544.5
    rows, report = {}, []
    for name in NAMES:
        real = truth(name, days)
        a, e, i, L, w, N, rate = START[name]
        begin = np.array([a, e, i, L, w, N, 0, 0, 0, rate, 0, 0], float)
        scale = np.array([1e-3, 1e-3, 0.01, 0.1, 0.1, 0.1] * 2)
        size = np.linalg.norm(real, axis=0).mean()
        fit = least_squares(lambda q: ((place(begin + q * scale, T) - real) / size).ravel(), np.zeros(12), x_scale='jac', method='trf')
        p = begin + fit.x * scale
        gap = place(p, T) - real
        away = np.degrees(np.linalg.norm(np.cross(real.T, gap.T), axis=1) / np.linalg.norm(real, axis=0) ** 2) * 60
        rows[name] = p
        report.append((name, away.max(), away[recent].max(), np.abs(np.linalg.norm(real + gap, axis=0) - np.linalg.norm(real, axis=0)).max() * o.AU))
        print(f'{name:8s} 向きのずれ 最大{away.max():.2f}分角(2000年以降 {away[recent].max():.2f}) 距離のずれ 最大{report[-1][3]:.0f}km', flush=True)
    span = np.arange(2451544.5, 2469807.5, 0.37)
    fits = moon(span)
    print('月 経度のずれ 最大%.2f度 緯度 %.2f度 距離 %.0fkm' % tuple(np.abs(left).max() for _, left in fits))
    G = 6.67430e-20  # km3/kg/s2
    unit = o.AU ** 3 / 86400 ** 2
    gm = {name: getattr(o.ephemeris, key) * unit for name, key in zip(NAMES, ('GM1', 'GM2', 'GMB', 'GM4', 'GM5', 'GM6', 'GM7', 'GM8'))}
    gm['moon'] = gm['earth'] / (1 + o.ephemeris.EMRAT)
    gm['earth'] -= gm['moon']
    digits = (8, 8, 7, 6, 6, 6)
    with open(path, 'w') as out:
        out.write('// tools/planets/elements.py が作る。JPL の天体暦 DE421 の、1950〜2050年の位置に合わせた軌道の要素\n\n')
        out.write('// 惑星ごとに、長半径(天文単位)・離心率・傾き・平均経度・近日点の経度・昇交点の経度(度)と、それぞれの100年あたりの変化\n')
        out.write('export const ELEMENTS = {\n')
        for name, p in rows.items():
            out.write(f"  {name}: [{', '.join(f'{x:.{digits[k % 6]}f}' for k, x in enumerate(p))}],\n")
        out.write('} as const;\n\n// 月の経度・緯度(度)・地球からの距離(km)の、主な項の係数。角度の組み合わせは orbits.ts にある\n')
        for label, (fit, _), places in zip(('MOON_LON', 'MOON_LAT', 'MOON_FAR'), fits, (4, 4, 0)):
            out.write(f"export const {label} = [{', '.join(f'{x:.{places}f}' for x in fit)}];\n")
        out.write('\n// 質量(10の24乗kg)。DE421 の重力定数×質量から\nexport const MASS = {\n')
        for name in [*NAMES[:3], 'moon', *NAMES[3:]]:
            out.write(f'  {name}: {gm[name] / G / 1e24:.5g},\n')
        out.write('} as const;\n')


if __name__ == '__main__':
    main(sys.argv[1])
