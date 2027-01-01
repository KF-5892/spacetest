"""主な衛星の軌道を、JPL の衛星暦(SPK)に合わせて求め、src/sky/satellites.ts を書き出す。

  pip install numpy scipy jplephem
  python moons.py <元のファイルを置くフォルダー> ../../src/sky/satellites.ts

元のファイルは、USGS の画像処理ソフト ISIS 用の公開データから取り寄せる(合わせて約2.3GB)。
  衛星暦: mar097(火星)・jup310(木星)・sat425(土星)・ura111(天王星)・nep081(海王星)
  自転の式: pck00010_msgr_v23.tpc(IAU の2009年版)、cpck15Dec2017_2019Shape.tpc(土星の探査機カッシーニが使った版)

軌道は、ゆっくり回る楕円と、少ない数の波で表す。d は J2000 からの日数、角度は度。
  平均経度  λ = λ0 + n d + q d² + Σ a sin(f + r d)
  離心率と近点の向き  z = Σ a exp i(f + r d)    (|z| が離心率、偏角が近点の経度)
  傾きと節の向き      ζ = Σ a exp i(f + r d)    (|ζ| が傾きの半分のサイン、偏角が節の経度)
始めの値は、位置と速さから求めた軌道の要素を、周波数に分けて決める。そのあと、全部の数を、位置に直接合わせ直す。

自転は、惑星へいつも同じ面を向けるものとして、軌道から求める。地図の経度の、惑星の真下の点(lock)だけを、
自転の式から、探査機が写した時期の平均として求める。
"""
import json
import os
import re
import sys
import urllib.request
from multiprocessing import Pool

import numpy as np
from jplephem.spk import SPK
from scipy.optimize import least_squares

SOURCE = 'https://asc-isisdata.s3.us-west-2.amazonaws.com/usgs_data/'
T0, FIRST, LAST = 2451545.0, 2433283.5, 2470173.0  # 2000年1月1日正午、1950年1月1日、2051年1月1日
SPAN = 18262.0  # 角度の変化を、50年あたりにそろえて解く
LOOKS = 1 << 19  # 周波数に分けるときの、時刻の数
GRAVITY = 6.67430e-20  # km3/kg/s2
DAY2 = 86400.0 ** 2
rad, deg = np.radians, np.degrees

# 惑星ごとの、衛星暦・重心・惑星の番号、惑星だけの GM(km3/s2)、基準の面(惑星の赤道)の始めの値、探査機が写した時期、質量の出典の番号
PLANETS = {
    'mars': ('mar097', 4, 499, 42828.37362, (317.681, -0.106, 52.887, -0.061), (2004, 2016)),
    'jupiter': ('jup310', 5, 599, 126686534.196, (268.057, -0.006, 64.495, 0.002), (1979, 2002)),
    'saturn': ('sat425', 6, 699, 37931206.275, (40.589, -0.036, 83.537, -0.004), (2004.5, 2017.7)),
    'uranus': ('ura111', 7, 799, 5793951.322, (77.311, 0, 15.175, 0), (1986.05, 1986.08)),
    'neptune': ('nep081', 8, 899, 6835099.502, (119.36, 0, -43.46, 0), (1989.63, 1989.66)),
}
# 衛星: 惑星、番号、GM(km3/s2、衛星暦の説明の値)
MOONS = {
    'phobos': ('mars', 401, 7.087546e-4), 'deimos': ('mars', 402, 9.61557e-5),
    'io': ('jupiter', 501, 5959.924), 'europa': ('jupiter', 502, 3202.740), 'ganymede': ('jupiter', 503, 9887.820), 'callisto': ('jupiter', 504, 7179.305),
    'mimas': ('saturn', 601, 2.503572), 'enceladus': ('saturn', 602, 7.210561), 'tethys': ('saturn', 603, 41.213428), 'dione': ('saturn', 604, 73.116062),
    'rhea': ('saturn', 605, 153.941637), 'titan': ('saturn', 606, 8978.137026), 'iapetus': ('saturn', 608, 120.527309),
    'miranda': ('uranus', 705, 4.319517), 'ariel': ('uranus', 701, 83.463444), 'umbriel': ('uranus', 702, 85.093381), 'titania': ('uranus', 703, 226.943700), 'oberon': ('uranus', 704, 205.323430),
    'triton': ('neptune', 801, 1427.598),
}
OWN = {'titan', 'iapetus', 'callisto', 'oberon', 'titania', 'deimos'}  # 惑星の赤道ではなく、自分の軌道の極の平均から始めるもの
SPEEDING = {'phobos', 'deimos'}  # 潮の力で、少しずつ速くなったり遅くなったりする分(q)を入れるもの
# 拾う波の、いちばん小さい大きさ(平均経度は度、z と ζ はそのまま)と、数の上限
FINE = {'mimas': ((0.006, 1e-4, 1e-4), (18, 7, 4)), 'europa': ((0.008, 1.2e-4, 1.2e-4), (9, 7, 4))}
COARSE = ((0.012, 1.2e-4, 1.2e-4), (9, 7, 4))

folder = ''
opened = {}


def source(path):
    """公開データを手元に取り寄せて、その場所を返す"""
    file = os.path.join(folder, os.path.basename(path))
    if not os.path.exists(file):
        urllib.request.urlretrieve(SOURCE + path, file + '.part')
        os.replace(file + '.part', file)
    return file


def states(name, d):
    """惑星の中心から見た衛星の位置(km)と速さ(km/日)。天の赤道の座標"""
    planet, number, _ = MOONS[name]
    book, _, centre, *_ = PLANETS[planet]
    if planet not in opened:
        opened[planet] = SPK.open(source(f'base/kernels/spk/{book}.bsp'))
    jd = np.asarray(d, float) + T0
    both = []
    for target in (number, centre):
        out = np.full((6, len(jd)), np.nan)
        for part in opened[planet].segments:
            inside = (jd >= part.start_jd) & (jd <= part.end_jd)
            if part.target == target and inside.any():
                out[:, inside] = part.compute(jd[inside])
        both.append(out)
    gap = both[0] - both[1]
    return gap[:3], gap[3:] * 86400


def frame(pole, d):
    """基準の面の、節の向き・それに直角な向き・極。pole は [赤経, 100年の変化, 赤緯, 100年の変化]"""
    T = np.asarray(d) / 36525
    ra, dec = rad(pole[0] + pole[1] * T), rad(pole[2] + pole[3] * T)
    up = np.array([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)])
    x = np.array([-np.sin(ra), np.cos(ra), 0 * ra])
    return np.array([x, np.cross(up.T, x.T).T, up])


def mean_longitude(p, d):
    lon = rad(p['lon'][0] + p['lon'][1] * d + p['lon'][2] * d * d)
    for a, f, r in p['sway']:
        lon = lon + rad(a) * np.sin(rad(f + r * d))
    return lon


def place(p, d):
    """式から求めた位置(km)。src/sky/orbits.ts の satelliteAt と同じ計算"""
    total = lambda waves: sum((a * np.exp(1j * rad(f + r * d)) for a, f, r in waves), np.zeros(len(d), complex))
    z, s = total(p['round']), total(p['lean'])
    e, w = abs(z), np.angle(z)
    M = mean_longitude(p, d) - w
    E = M + e * np.sin(M)
    for _ in range(5):
        E = E - (E - e * np.sin(E) - M) / (1 - e * np.cos(E))
    flat = ((np.cos(E) - e) + 1j * np.sqrt(1 - e * e) * np.sin(E)) * np.exp(1j * w) * p['far']
    u, v, a, b = flat.real, flat.imag, s.real, s.imag
    c = np.sqrt(1 - a * a - b * b)
    k = 2 * (a * v - b * u)  # 節を軸に傾ける(四元数 (a, b, 0, c) による回転)
    return np.einsum('jin,jn->in', frame(p['pole'], d), np.array([u + b * k, v - a * k, c * k]))


def osculating(name, pole, d):
    """その時刻の要素 a λ z ζ"""
    r, v = (np.einsum('ijn,jn->in', frame(pole, d), q) for q in states(name, d))
    mu = (PLANETS[MOONS[name][0]][3] + MOONS[name][2]) * DAY2
    R = np.linalg.norm(r, axis=0)
    h = np.cross(r.T, v.T).T
    up = h / np.linalg.norm(h, axis=0)
    s = np.sqrt((1 - up[2]) / 2) * np.exp(1j * np.arctan2(up[0], -up[1]))
    a, b = s.real, s.imag
    c = np.sqrt(1 - a * a - b * b)

    def lay(q):  # 節を軸に、軌道の面を基準の面へ倒す
        tx, ty, tz = -2 * b * q[2], 2 * a * q[2], 2 * (b * q[0] - a * q[1])
        return (q[0] + c * tx - b * tz) + 1j * (q[1] + c * ty + a * tz)
    z = lay(np.cross(v.T, h.T).T / mu - r / R)
    e, w = abs(z), np.angle(z)
    f = np.angle(lay(r)) - w
    E = 2 * np.arctan2(np.sqrt(1 - e) * np.sin(f / 2), np.sqrt(1 + e) * np.cos(f / 2))
    return 1 / (2 / R - (v ** 2).sum(0) / mu), E - e * np.sin(E) + w, z, s


def peaks(x, d, most, least, real=False, drift=1):
    """x を、大きい順に波へ分ける。real なら a sin(f + r d)、そうでなければ a exp i(f + r d)"""
    n, dt = len(d), d[1] - d[0]
    w, middle, freq = np.hanning(n), d.mean(), np.fft.fftfreq(n, dt) * 2 * np.pi
    few = slice(None, None, max(1, n // 60000))
    base = [(d / SPAN) ** k for k in range(drift + 1)] if real else []
    rates, out, left = [], [], x.copy()
    if real:
        c, *_ = np.linalg.lstsq(np.array(base).T[few], x[few], rcond=None)
        left = x - sum(a * b for a, b in zip(c, base))
    while len(rates) < most:
        size = abs(np.fft.fft(left * w)) / w.sum()
        if real:
            size = 2 * size
            size[freq <= 2 * np.pi / (1.45 * n * dt)] = 0
        k = int(size.argmax())
        if size[k] < least:
            break
        # 周波数を、升目より細かく決める(黄金分割)
        skip = max(1, min(int(0.05 * 2 * np.pi / (abs(freq[k]) + 1e-9) / dt) or 1, n // 4000)) if abs(freq[k]) * dt < 0.3 else 1
        part, t = (left * w)[::skip], (d - middle)[::skip]
        power = lambda r: abs(np.vdot(np.exp(1j * r * t), part))
        step, g = 2 * np.pi / (n * dt), (np.sqrt(5) - 1) / 2
        a, b = freq[k] - step, freq[k] + step
        p, q = b - g * (b - a), a + g * (b - a)
        fp, fq = power(p), power(q)
        for _ in range(20):
            if fp > fq:
                b, q, fq = q, p, fp
                p = b - g * (b - a)
                fp = power(p)
            else:
                a, p, fp = p, q, fq
                q = a + g * (b - a)
                fq = power(q)
        rates.append((a + b) / 2)
        # 今までの波の大きさを、まとめて合わせ直す
        if real:
            M = np.array(base + [wave(r * d) for r in rates for wave in (np.cos, np.sin)]).T
            c, *_ = np.linalg.lstsq(M[few], x[few], rcond=None)
            left = x - M @ c
            c = c[len(base):].reshape(-1, 2)
            out = [(np.hypot(p, q), np.arctan2(p, q), r) for (p, q), r in zip(c, rates)]
        else:
            c, *_ = np.linalg.lstsq(np.exp(1j * np.outer(d[few], rates)), x[few], rcond=None)
            left = x.copy()
            for r, size in zip(rates, c):
                left = left - size * np.exp(1j * r * d)
            out = [(abs(size), np.angle(size), r) for r, size in zip(rates, c)]
    return [(a, f, r) for a, f, r in out]


WAVES = ('sway', 'round', 'lean')


def pack(p):
    return np.concatenate([[p['far'] / 1e5], rad(p['pole']), [p['lon'][0], p['lon'][1] * SPAN, p['lon'][2] * SPAN ** 2],
                           *(np.ravel([(a, rad(f), rad(r * SPAN)) for a, f, r in p[k]]) for k in WAVES)])


def unpack(q, like):
    p = {'far': q[0] * 1e5, 'pole': list(deg(q[1:5])), 'lon': [q[5], q[6] / SPAN, q[7] / SPAN ** 2]}
    at = 8
    for k in WAVES:
        n = 3 * len(like[k])
        p[k] = [(a, deg(f), deg(r) / SPAN) for a, f, r in q[at:at + n].reshape(-1, 3)]
        at += n
    return p


def own_pole(name, d):
    """軌道の極の、赤経と赤緯の1次式。節がひと回りするダイモスは、円をあてはめて中心を取る"""
    r, v = states(name, d)
    h = np.cross(r.T, v.T).T
    h /= np.linalg.norm(h, axis=0)
    if name == 'deimos':
        n = np.linalg.svd(h.T - h.mean(1), full_matrices=False)[2][2]
        n = n * np.sign(n @ h.mean(1))
        return [deg(np.arctan2(n[1], n[0])) % 360, 0, deg(np.arcsin(n[2])), 0]
    ra0 = np.arctan2(h[1].mean(), h[0].mean())
    ra = ra0 + np.angle(np.exp(1j * (np.arctan2(h[1], h[0]) - ra0)))
    (b, a), (e, c) = np.polyfit(d / 36525, ra, 1), np.polyfit(d / 36525, np.arcsin(h[2]), 1)
    return [deg(a) % 360, deg(b), deg(c), deg(e)]


def fit(name):
    planet = MOONS[name][0]
    least, most = FINE.get(name, COARSE)
    end = 2469807.0 if planet == 'saturn' else LAST  # 土星の衛星暦は、2050年1月1日まで
    speeding = name in SPEEDING
    d = np.linspace(FIRST, end, LOOKS) - T0
    far = np.linalg.norm(states(name, d[::997])[0], axis=0).mean()
    pole = own_pole(name, d[::101]) if name in OWN else list(PLANETS[planet][4])
    axis, lam, z, s = osculating(name, pole, d)
    n = np.angle(np.exp(1j * np.diff(lam)).mean()) / (d[1] - d[0])
    k = (z * np.exp(-1j * lam)).mean()  # 惑星の扁平さで、いつも近点にいるように見える分。距離のほうへ移す
    z = z - k * np.exp(1j * lam)
    turn = np.unwrap(np.angle(np.exp(1j * (lam - n * d))))
    sway = peaks(turn, d, most[0], rad(least[0]), True, 2 if speeding else 1)
    c = np.polyfit(d, turn - sum((a * np.sin(f + r * d) for a, f, r in sway), 0 * d), 2 if speeding else 1)
    plain = lambda waves, scale=1: [(scale * a, deg(f), deg(r)) for a, f, r in waves]
    p = {'far': axis.mean() * (1 - k.real), 'pole': pole, 'lon': [deg(c[-1]) % 360, deg(n + c[-2]), deg(c[0]) if speeding else 0.0],
         'sway': plain(sway, deg(1)), 'round': plain(peaks(z, d, most[1], least[1])), 'lean': plain(peaks(s, d, most[2], least[2]))}
    rng = np.random.default_rng(7)
    tests = rng.uniform(FIRST - T0, end - T0, 40000)
    days = np.sort(rng.uniform(FIRST - T0, end - T0, 7000))
    real, sure = states(name, days)[0], states(name, tests)[0]
    start = pack(p)
    free = np.ones(len(start), bool)
    free[7] = speeding

    def cost(x):
        q = start.copy()
        q[free] = x
        with np.errstate(invalid='ignore'):
            return np.nan_to_num(((place(unpack(q, p), days) - real) / far).ravel() * 1e3, nan=1e3)
    q = start.copy()
    q[free] = least_squares(cost, start[free], x_scale='jac', method='trf', max_nfev=15).x
    p = tidy(unpack(q, p))
    gap = deg(np.linalg.norm(place(p, tests) - sure, axis=0) / far)
    p['gap'] = [float(np.sqrt((gap ** 2).mean())), float(gap.max())]
    p['lock'] = round(under(name), 2)
    p['shape'] = shape(name, p)
    print(f"{name:10s} 波 {len(p['sway'])}+{len(p['round'])}+{len(p['lean'])}  ずれ rms {p['gap'][0]:.4f}° 最大 {p['gap'][1]:.4f}°  惑星の真下の経度 {p['lock']:.2f}°  離心率 {p['shape'][0]} 傾き {p['shape'][1]}°", flush=True)
    return p


def tidy(p):
    """書き出す桁に丸める。角度の速さは、50年たっても0.001度に収まる桁を残す"""
    angle = lambda f: round(f % 360, 3)
    return {'far': round(p['far'], 1), 'pole': [round(x, 4) for x in p['pole']],
            'lon': [angle(p['lon'][0]), round(p['lon'][1], 9), float(f"{p['lon'][2]:.5g}")],
            'sway': [(round(a, 4), angle(f), round(r, 7)) for a, f, r in (w if w[0] > 0 else (-w[0], w[1] + 180, w[2]) for w in p['sway'])],
            **{k: [(round(a, 6), angle(f), round(r, 7)) for a, f, r in (w if w[0] > 0 else (-w[0], w[1] + 180, w[2]) for w in p[k])] for k in ('round', 'lean')}}


def shape(name, p):
    """平均の離心率と、惑星の赤道に対する軌道の傾き(度)。90度を超えるのは、惑星の自転と逆向きに回るもの"""
    planet = MOONS[name][0]
    d = np.linspace(FIRST, 2469807.0, 20001) - T0
    e = abs(sum((a * np.exp(1j * rad(f + r * d)) for a, f, r in p['round']), np.zeros(len(d), complex))).mean()
    r, v = states(name, d)
    h = np.cross(r.T, v.T).T
    up = frame((299.36, 0, 43.46, 0) if planet == 'neptune' else PLANETS[planet][4], d)[2]
    return [float(f'{e:.2g}'), round(float(deg(np.arccos((h * up).sum(0) / np.linalg.norm(h, axis=0))).mean()), 2)]


def constants(path):
    """自転の式(PCK)を読む"""
    with open(path, errors='replace') as file:
        text = ''.join(re.findall(r'\\begindata(.*?)\\begintext', file.read() + '\\begintext', re.S))
    return {m[1]: [float(x.replace('D', 'E')) for x in m[2].replace(',', ' ').split()] for m in re.finditer(r'(BODY\d+_\w+)\s*\+?=\s*\(([^)]*)\)', text)}


def spin(name, d):
    """自転の式による、北極と、経度0度の向き"""
    planet, number, _ = MOONS[name]
    K = constants(source('cassini/kernels/pck/cpck15Dec2017_2019Shape.tpc' if planet == 'saturn' else 'base/kernels/pck/pck00010_msgr_v23.tpc'))
    T = d / 36525
    of = lambda key: np.array(K.get(f'BODY{number}_{key}', [0.0]))
    angles = np.array(K[f'BODY{number // 100}_NUT_PREC_ANGLES']).reshape(-1, 2)
    angles = rad(angles[:, :1] + angles[:, 1:] * T)
    poly = lambda c, x: sum(a * x ** i for i, a in enumerate(c))
    wave = lambda c, kind: (c[:, None] * kind(angles[:len(c)])).sum(0) if len(c) > 1 else 0
    ra = rad(poly(of('POLE_RA'), T) + wave(of('NUT_PREC_RA'), np.sin))
    dec = rad(poly(of('POLE_DEC'), T) + wave(of('NUT_PREC_DEC'), np.cos))
    turned = rad(poly(of('PM'), d) + wave(of('NUT_PREC_PM'), np.sin))
    if name == 'europa':
        turned += rad(0.032)  # 2020年に、クレーター「キーリクス」の位置に合わせて直された分(36.022度→36.054度)
    up = np.array([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)])
    node = np.array([-np.sin(ra), np.cos(ra), 0 * ra])
    return up, node * np.cos(turned) + np.cross(up.T, node.T).T * np.sin(turned)


def season(name):
    """探査機が写した時期(J2000 からの日数)"""
    return (np.linspace(*PLANETS[MOONS[name][0]][5], 8001) - 2000) * 365.25


def under(name):
    """自転の式で見た、惑星の真下の点の東経。探査機が写した時期の平均"""
    if name in SPEEDING:
        return 0.0  # 式のほうが、軌道の速さの変化に合っていない。決めかたのとおり、平均で0度とする
    d = season(name)
    up, prime = spin(name, d)
    r = states(name, d)[0]
    lon = np.arctan2((-r * np.cross(up.T, prime.T).T).sum(0), (-r * prime).sum(0))
    return float(deg(np.angle(np.exp(1j * lon).mean())))


def write(path, rows):
    number = lambda x: f'{x:.10g}' if abs(x) >= 1e-4 or x == 0 else f'{x:.5g}'
    waves = lambda rows: '[' + ', '.join('[' + ', '.join(number(x) for x in row) + ']' for row in rows) + ']'
    with open(path, 'w') as out:
        out.write('''// tools/planets/moons.py が作る。JPL の衛星暦の、1950〜2050年の位置に合わせた軌道の式。使い方は orbits.ts の satelliteAt
// far: 長半径(km)、pole: 基準の面の極の赤経・100年の変化・赤緯・100年の変化(度)
// lon: 平均経度・1日あたりの変化・1日の2乗あたりの変化(度)、sway: 平均経度の揺れ [大きさ(度), 始めの角度, 1日あたりの角度]
// round: 離心率と近点の向き、lean: 傾きと節の向き。どちらも [大きさ, 始めの角度, 1日あたりの角度] の回る矢の和
// lock: 惑星の真下の点の東経(度)、shape: 平均の離心率と、惑星の赤道に対する軌道の傾き(度。90度を超えるのは、惑星の自転と逆向きに回るもの)

export type Wave = readonly [size: number, start: number, rate: number];
export interface Satellite {
  far: number;
  pole: readonly [number, number, number, number];
  lon: readonly [number, number, number];
  sway: readonly Wave[];
  round: readonly Wave[];
  lean: readonly Wave[];
  lock: number;
  shape: readonly [round: number, lean: number];
}

export const SATELLITES = {
''')
        for name in MOONS:
            p = rows[name]
            out.write(f"  {name}: {{ // JPL の衛星暦との差は、惑星から見た角度で、二乗平均{p['gap'][0]:.3f}度・最大{p['gap'][1]:.3f}度\n")
            out.write(f"    far: {p['far']}, pole: [{', '.join(map(number, p['pole']))}], lon: [{', '.join(map(number, p['lon']))}], lock: {number(p['lock'])}, shape: [{', '.join(map(number, p['shape']))}],\n")
            for k in WAVES:
                out.write(f'    {k}: {waves(p[k])},\n')
            out.write('  },\n')
        out.write('} satisfies Record<string, Satellite>;\n\n// 質量(10の24乗kg)。衛星暦の説明にある重力定数×質量から\nexport const SATELLITE_MASS = {\n')
        for name, (_, _, gm) in MOONS.items():
            out.write(f'  {name}: {gm / GRAVITY / 1e24:.5g},\n')
        out.write('} as const;\n')


def begin(place):
    global folder
    folder = place


def main(place, path):
    begin(place)
    for planet in PLANETS.values():
        source(f'base/kernels/spk/{planet[0]}.bsp')
    with Pool(min(4, os.cpu_count()), begin, (place,)) as pool:
        rows = dict(zip(MOONS, pool.map(fit, MOONS, chunksize=1)))
    with open(os.path.join(place, 'moons.json'), 'w') as out:
        json.dump(rows, out)
    write(path, rows)


if __name__ == '__main__':
    main(*sys.argv[1:3])
