"""アプリの衛星の計算(src/sky/orbits.ts)を、JPL の衛星暦と、IAU の自転の式と比べる。

  node check.mjs <件数> | python check_moons.py <moons.py で元のファイルを置いたフォルダー>
"""
import json
import sys

import numpy as np

import moons as m

TILT = np.radians(23.4392911)
TO_ECLIPTIC = np.array([[1, 0, 0], [0, np.cos(TILT), np.sin(TILT)], [0, -np.sin(TILT), np.cos(TILT)]])

m.begin(sys.argv[1])
rows = json.load(sys.stdin)
days = np.array([row['date'] for row in rows]) / 86400000 + 2440587.5 + 69.184 / 86400 - m.T0
apart = lambda a, b: np.degrees(np.arctan2(np.linalg.norm(np.cross(a.T, b.T), axis=1), (a * b).sum(0)))
print('衛星       向きのずれ(度) 距離のずれ(%)  探査機が写した時期の、IAU の式との差: 北極 経度0度(度)')
for name, (planet, *_) in m.MOONS.items():
    use = days < (18262 if planet == 'saturn' else 18500)
    at, pole, prime = (np.array([row['moons'][name][k] for row in rows]).T[:, use] for k in range(3))
    d = days[use]
    real = TO_ECLIPTIC @ m.states(name, d)[0]
    far = np.linalg.norm(at, axis=0) / np.linalg.norm(real, axis=0) - 1
    first, last = ((year - 2000) * 365.25 for year in m.PLANETS[planet][5])
    near = np.flatnonzero((d > first - 200) & (d < last + 200))
    up, zero = (TO_ECLIPTIC @ v for v in m.spin(name, d[near]))
    print(f'{name:10s} {apart(at, real).max():10.3f} {100 * abs(far).max():12.3f} {apart(up, pole[:, near]).max():28.2f} {apart(zero, prime[:, near]).max():8.2f}   {len(near)}件')
