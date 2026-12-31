"""アプリの距離と方位の計算(src/sky/geodesy.ts)を、最短の道のり(pyproj の Geod)と比べる。

  node check_paths.mjs <件数> | python check_paths.py
"""
import json
import sys

import numpy as np
from pyproj import Geod

import orbits as o

MOON = 1737.4
print('天体      近く(m)   30度まで(%)  90度まで(%) 150度まで(%)   どこでも(%)  方位(度、30度まで) 中点(%、30度まで)')
for body in json.load(sys.stdin):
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
