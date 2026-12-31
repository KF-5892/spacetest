"""アプリの位置の計算(src/sky/orbits.ts)を、天体暦 DE421 と比べる。

  node check.mjs <件数> | python check.py
"""
import json
import sys

import numpy as np

import orbits as o
from elements import TO_ECLIPTIC

worst = {}
for row in json.load(sys.stdin):
    jd = row['date'] / 86400000 + 2440587.5 + 69.184 / 86400
    for name, value in row['at'].items():
        value = np.array(value)
        if name == 'moon':
            real = TO_ECLIPTIC @ o.ephemeris.position('moon', jd).ravel()
        else:
            body = 'earthmoon' if name == 'earth' else name
            real = TO_ECLIPTIC @ (o.ephemeris.position(body, jd) - o.ephemeris.position('sun', jd)).ravel() / o.AU
        turn = np.degrees(np.arctan2(np.linalg.norm(np.cross(real, value)), real @ value)) * 60
        far = abs(np.linalg.norm(value) / np.linalg.norm(real) - 1) * 100
        kept = worst.setdefault(name, [0, 0, 0])
        kept[0], kept[1] = max(kept[0], turn), max(kept[1], far)
    # 北極と経度0度の向きを、IAU の式で別に計算したものと比べる
    for name, (pole, prime) in row['axes'].items():
        if name == 'moon':
            # DE421 の月の秤動(オイラー角)から。慣性の主軸の座標で、IAU の座標とは0.03度ほど違う
            a, b, c = o.ephemeris.position('librations', jd).ravel()
            z = lambda t: np.array([[np.cos(t), np.sin(t), 0], [-np.sin(t), np.cos(t), 0], [0, 0, 1]])
            x = np.array([[1, 0, 0], [0, np.cos(b), np.sin(b)], [0, -np.sin(b), np.cos(b)]])
            turn = z(c) @ x @ z(a)
            gap = max(np.degrees(np.arccos(np.clip(TO_ECLIPTIC @ u @ np.array(v), -1, 1))) for u, v in ((turn[2], pole), (turn[0], prime)))
            worst[name][2] = max(worst[name][2], gap)
            continue
        equator, polar, poles, (w0, w1) = o.BODIES[name]
        T = (jd - o.J2000) / 36525
        ra, dec = np.radians(poles(T))
        up = np.array([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)])
        node = np.array([-np.sin(ra), np.cos(ra), 0])
        spin = np.radians(w0 + w1 * (jd - o.J2000))
        zero = node * np.cos(spin) + np.cross(up, node) * np.sin(spin)
        gap = max(np.degrees(np.arccos(np.clip(TO_ECLIPTIC @ a @ np.array(b), -1, 1))) for a, b in ((up, pole), (zero, prime)))
        worst[name][2] = max(worst[name][2], gap)
print('天体      向きのずれ(分角) 距離のずれ(%) 自転の向きのずれ(度)')
for name, (turn, far, gap) in worst.items():
    print(f'{name:8s} {turn:12.2f} {far:14.3f} {gap:16.2f}')
