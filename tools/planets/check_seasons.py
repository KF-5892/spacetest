"""季節と日の当たり方の計算(src/sky/seasons.ts)を、天体暦 DE421 と、時間をこまかく刻んで足し合わせた値と比べる。

  node check_seasons.mjs <件数> | python check_seasons.py
"""
import json
import sys

import numpy as np

import orbits as o
from elements import TO_ECLIPTIC

FLUX = 1361.0
SUN = 695700.0
DAY = 86400000


def frame(name, jd):
    """北極と、経度0度・東経90度の向き(J2000 の赤道座標)"""
    if name == 'moon':  # 月は、DE421 の秤動から。慣性の主軸の座標で、IAU の座標とは0.03度ほど違う
        a, b, c = o.ephemeris.position('librations', jd).ravel()
        z = lambda t: np.array([[np.cos(t), np.sin(t), 0], [-np.sin(t), np.cos(t), 0], [0, 0, 1]])
        x = np.array([[1, 0, 0], [0, np.cos(b), np.sin(b)], [0, -np.sin(b), np.cos(b)]])
        east, side, pole = z(c) @ x @ z(a)
        return pole, east, side
    _, _, poles, (w0, w1) = o.BODIES[name]
    ra, dec = np.radians(poles((jd - o.J2000) / 36525))
    pole = np.array([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)])
    node = np.array([-np.sin(ra), np.cos(ra), 0])
    spin = np.radians(w0 + w1 * (jd - o.J2000))
    if name == 'neptune':  # 自転の、ゆっくりした揺れ
        spin -= np.radians(0.48) * np.sin(o.node((jd - o.J2000) / 36525))
    east = node * np.cos(spin) + np.cross(pole, node) * np.sin(spin)
    return pole, east, np.cross(pole, east)


def home(name, jd):
    """太陽から見た惑星(km)。地球と月では、2つの重心"""
    body = 'earthmoon' if name in ('earth', 'moon') else name
    return (o.ephemeris.position(body, jd) - o.ephemeris.position('sun', jd)).ravel()


def sun(name, jd):
    """太陽が真上に来る緯度・経度、距離、季節の角度"""
    at = home(name, jd)
    way = -o.unit(at)
    pole, east, side = frame(name, jd)
    step = 0.01
    normal = o.unit(np.cross(home(name, jd - step), home(name, jd + step)))  # 軌道面
    start = o.unit(np.cross(pole, normal))
    turn = np.degrees(np.arctan2(way @ np.cross(normal, start), way @ start)) % 360
    return np.degrees(np.arcsin(way @ pole)), np.degrees(np.arctan2(way @ side, way @ east)), np.linalg.norm(at) / o.AU, turn


julian = lambda date: date / DAY + 2440587.5 + 69.184 / 86400
wrap = lambda x: (x + 180) % 360 - 180


def brute(name, jd, lat, day, limit):
    """1日(昼と夜)をこまかく刻み、自転させながら、地面に当たる光を足し合わせる。公転で太陽が動く分は、止めておく"""
    way = -o.unit(home(name, jd))
    pole, east, side = frame(name, jd)
    turns = np.linspace(0, 2 * np.pi, 20001)[:-1]
    up = np.sin(np.radians(lat)) * (way @ pole) + np.cos(np.radians(lat)) * (np.cos(turns) * (way @ east) + np.sin(turns) * (way @ side))
    flux = FLUX / (np.linalg.norm(home(name, jd)) / o.AU) ** 2
    return flux * np.maximum(up, 0).mean(), np.pi * (np.degrees(np.arcsin(up)) > limit).mean()


data = json.load(sys.stdin)
print('天体      真上の緯度  経度  季節の角度(度) 距離(%) | 節目の日(日)  近日点・遠日点(日) | 1日の平均の光(%) 昼の長さ(分)')
for name, it in data.items():
    if name == 'slow':
        continue
    worst = np.zeros(8)
    for i, one in enumerate(it['suns']):
        jd = julian(one['date'])
        lat, lon, au, turn = sun(name, jd)
        worst[:4] = np.maximum(worst[:4], [abs(one['lat'] - lat), abs(wrap(one['lon'] - lon)) * np.cos(np.radians(lat)), abs(wrap(one['turn'] - turn)), 100 * abs(one['au'] / au - 1)])
        if i % 4:
            continue
        limit = -np.degrees(SUN / (au * o.AU)) - (34 / 60 if name == 'earth' else 0)
        for where, half, mean in zip(it['lats'], one['half'], one['mean']):
            light, day = brute(name, jd, where, it['day'], limit)
            worst[6] = max(worst[6], 100 * abs(mean - light) / (FLUX / au ** 2 / np.pi))
            if abs(where) < 90:  # 極では、昼と夜が、半年ごとに入れ替わる
                worst[7] = max(worst[7], abs(half - day) / np.pi * it['day'] * 60 if name in ('earth', 'mars') else 0)
    for turn, dates in zip((0, 90, 180, 270), it['turns']):
        for date in dates:
            jd = julian(date)
            rate = (wrap(sun(name, jd + 1)[3] - sun(name, jd - 1)[3])) / 2
            worst[4] = max(worst[4], abs(wrap(sun(name, jd)[3] - turn)) / rate)
    for far, dates in zip((1, -1), it['near']):
        for date in dates:
            jd = julian(date)
            span = max(4, 0.03 * abs(365 if name == 'moon' else np.pi * 2 * au ** 1.5 * 58.13))
            days = np.linspace(-span, span, 401)
            body = 'earth' if name == 'moon' else name
            off = [far * np.linalg.norm(o.heliocentric(body, jd + d)) for d in days]
            worst[5] = max(worst[5], abs(days[int(np.argmin(off))]))
    print(f'{name:8s} {worst[0]:8.3f} {worst[1]:8.3f} {worst[2]:8.3f} {worst[3]:12.4f} | {worst[4]:8.3f} {worst[5]:12.2f} | {worst[6]:10.3f} {worst[7]:12.2f}')

# 水星: 自転と公転をさせながら、2年(1日)を足し合わせる
most = 0
start = julian(1798761600000)
days = np.linspace(0, data['mercury']['day'] / 24, 2001)[:-1]
track = [(sun('mercury', start + d)) for d in days]
for lat, lon, mean in data['slow']:
    total = np.mean([FLUX / au ** 2 * max(0, np.sin(np.radians(lat)) * np.sin(np.radians(a)) + np.cos(np.radians(lat)) * np.cos(np.radians(a)) * np.cos(np.radians(lon - b))) for a, b, au, _ in track])
    most = max(most, abs(mean - total))
    if lat == 0:
        print(f'水星の赤道 東経{lon:5.0f}度: 1日の平均 {mean:7.1f} W/m2(別の計算 {total:7.1f})')
print(f'水星の1日の平均の光: 差は最大 {most:.1f} W/m2')
