"""アプリの距離と方位の計算(src/sky/geodesy.ts)を、最短の道のりと比べる。惑星と月は pyproj の Geod、3つの半径の違う衛星は自前の計算による。

  node check_paths.mjs <件数> | python check_paths.py
  node check_paths.mjs 2000 phobos,io,enceladus | python check_paths.py
"""
import json
import sys

import numpy as np

MOON = 1737.4


def shortest(axes, p, q, way, km, steps=160):
    """3つの半径の違う楕円体の上の、いちばん短い道。始点から向き way へ道のり km だけ進む道を計算し、終点に着くまで直す。
    戻り値は、道のりと、出る向き(ラジアン)と、終点とのずれ"""
    square = np.array(axes) ** 2

    def frame(at):
        up = at / square
        up = up / np.linalg.norm(up, axis=1, keepdims=True)
        north = np.cross(up, np.cross([0, 0, 1], at))
        north /= np.linalg.norm(north, axis=1, keepdims=True)
        return np.cross(north, up), north  # 東と北。どちらも、地面に沿った向き

    def reach(way, km):
        east, north = frame(p)
        at, go = p.copy(), east * np.sin(way)[:, None] + north * np.cos(way)[:, None]
        h = km[:, None] / steps

        def bend(at, go):
            out = at / square
            return -out * ((go ** 2 / square).sum(1) / (out ** 2).sum(1))[:, None]

        for _ in range(steps):
            k1, l1 = go, bend(at, go)
            k2, l2 = go + h / 2 * l1, bend(at + h / 2 * k1, go + h / 2 * l1)
            k3, l3 = go + h / 2 * l2, bend(at + h / 2 * k2, go + h / 2 * l2)
            k4, l4 = go + h * l3, bend(at + h * k3, go + h * l3)
            at, go = at + h / 6 * (k1 + 2 * k2 + 2 * k3 + k4), go + h / 6 * (l1 + 2 * l2 + 2 * l3 + l4)
        return at

    east, north = frame(q)
    miss = lambda way, km: np.stack([((reach(way, km) - q) * axis).sum(1) for axis in (east, north)], 1)
    way, km = way.copy(), km.copy()
    for _ in range(12):
        now = miss(way, km)
        turn, more = 1e-6, 1e-6 * km
        slope = np.stack([(miss(way + turn, km) - now) / turn, (miss(way, km + more) - now) / more[:, None]], 2)
        step = np.linalg.solve(slope, -now[:, :, None])[:, :, 0]
        way, km = way + np.clip(step[:, 0], -0.3, 0.3), km * np.exp(np.clip(step[:, 1] / km, -0.3, 0.3))
    return km, way, np.linalg.norm(reach(way, km) - q, axis=1)


def moons(bodies):
    print('衛星        軸(km)                 30度まで(%)  90度まで(%)  方位(度、30度まで)  組')
    for body in bodies:
        a, b, c = body['axes']
        rows = body['rows']

        def place(name):  # 経度0度が x、東経90度が y、北極が z
            lat, lon = (np.radians([row[name][key] for row in rows]) for key in ('lat', 'lon'))
            way = np.stack([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)], 1)
            return way, way / np.sqrt((way ** 2 / np.array([a, b, c]) ** 2).sum(1))[:, None]

        (u, p), (v, q) = place('from'), place('to')
        apart = np.degrees(np.arctan2(np.linalg.norm(np.cross(u, v), axis=1), (u * v).sum(1)))
        km, bearing = np.array([row['km'] for row in rows]), np.radians([row['bearing'] for row in rows])
        pick = (apart > 0.5) & (apart < 90) & (np.abs(u[:, 2]) < 0.999) & (np.abs(v[:, 2]) < 0.999)
        real, way, miss = shortest((a, b, c), p[pick], q[pick], bearing[pick], km[pick])
        good = miss < 1e-6 * a
        over = np.abs(km[pick] / real - 1) * 100
        turn = np.abs((np.degrees(bearing[pick] - way) + 180) % 360 - 180)
        near = good & (apart[pick] < 30)
        print(f"{body['kind']:10s} {a:7.1f} {b:7.1f} {c:7.1f} {over[near].max():12.4f} {over[good].max():12.4f} {turn[near].max():14.3f} {good.sum():9d}/{pick.sum()}")


bodies = json.load(sys.stdin)
if bodies[0].get('axes'):
    moons(bodies)
    sys.exit()

import orbits as o  # 惑星の大きさ。DE421 を読み込むので、衛星だけのときは使わない
from pyproj import Geod

print('天体      近く(m)   30度まで(%)  90度まで(%) 150度まで(%)   どこでも(%)  方位(度、30度まで) 中点(%、30度まで)')
for body in bodies:
    a, c = (MOON, MOON) if body['kind'] == 'moon' else o.BODIES[body['kind']][:2]
    geod = Geod(a=a * 1000, b=c * 1000)
    rows = body['rows']
    # pyproj は、表面に垂直な向きから測った緯度を使う
    graphic = (lambda lat: lat) if body['graphic'] else (lambda lat: np.degrees(np.arctan2(np.sin(np.radians(lat)) * a ** 2, np.cos(np.radians(lat)) * c ** 2)))
    get = lambda name, key: np.array([row[name][key] for row in rows])
    p, q, m = [(get(name, 'lon'), graphic(get(name, 'lat'))) for name in ('from', 'to', 'middle')]
    way, _, real = geod.inv(*p, *q)
    km = np.array([row['km'] for row in rows])
    apart = np.degrees(real / 1000 / a)
    over = (km * 1000 / np.maximum(real, 1e-9) - 1) * 100
    turn = np.abs((np.array([row['bearing'] for row in rows]) - way + 180) % 360 - 180)
    lon, lat, _ = geod.fwd(*p, way, real / 2)
    side = geod.inv(lon, lat, *m)[2] / np.maximum(real, 1e-9) * 100
    near = real < 1e6
    line = [np.abs(km * 1000 - real)[near].max()] + [np.abs(over[(apart < limit) & (real > 1e4)]).max() for limit in (30, 90, 150, 181)]
    print(f"{body['kind']:8s} {line[0]:9.4f} " + ' '.join(f'{value:12.4f}' for value in line[1:]) + f' {turn[(apart < 30) & (real > 100)].max():12.4f} {side[(apart < 30) & (real > 100)].max():18.4f}')
