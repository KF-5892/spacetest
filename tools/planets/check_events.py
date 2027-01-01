"""衛星の経過・影の経過・掩蔽・食の時刻(src/sky/phenomena.ts)を、JPL の天体暦から求めた時刻と比べる。

  node check_events.mjs <惑星ごとの日数> | python check_events.py <moons.py で元のファイルを置いたフォルダー>

惑星は DE421、衛星は moons.py の衛星暦による。光の届く時間は、地球と衛星、地球と惑星、惑星と衛星の間の、それぞれに入れる。
どちらも、衛星の中心が、つぶれた回転楕円体の惑星に隠れるか、影に入るかで判定する。
"""
import json
import sys

import numpy as np

import moons as m
import orbits as o

m.begin(sys.argv[1])
DAY = 86400.0
length = lambda v: np.linalg.norm(v, axis=0)


def sunward(name, d):
    """太陽から見た位置(km、J2000 の赤道座標)。d は J2000 からの日数"""
    jd = d + o.J2000
    sun = o.ephemeris.position('sun', jd)
    if name != 'earth':
        return o.ephemeris.position(name, jd) - sun
    return o.ephemeris.position('earthmoon', jd) - o.ephemeris.position('moon', jd) * o.ephemeris.earth_share - sun


def depth(planet, moon, event, d):
    """起きていれば正、起きていなければ負になる値"""
    radius, polar, pole, _ = o.BODIES[planet]
    earth = sunward('earth', d)
    seen = d.copy()
    for _ in range(3):  # 惑星の、見えている姿の時刻
        seen = d - length(sunward(planet, seen) - earth) / o.LIGHT / DAY
    body = sunward(planet, seen)
    ra, dec = np.radians(pole(seen / 36525))
    ra, dec = np.broadcast_to(ra, d.shape), np.broadcast_to(dec, d.shape)
    up = np.stack([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)])
    round_ = lambda v: v + up * (v * up).sum(0) * (radius / polar - 1)  # 惑星を球に直す

    def moon_at(t):
        return sunward(planet, t) + m.states(moon, t)[0]

    def pierce(start, way):
        """start から way へ進む線が、惑星(seen の時刻の位置)をどれだけ深く通るか。始めに当たる所も返す"""
        p, w = round_(start - body), round_(way)
        w = w / length(w)
        ahead = -(p * w).sum(0)
        inside = radius ** 2 - (p ** 2).sum(0) + ahead ** 2
        return np.where(ahead > 0, inside, -radius ** 2), p + w * (ahead - np.sqrt(np.maximum(inside, 0)))

    if event in ('経過', '掩蔽'):
        t = seen.copy()
        for _ in range(3):
            t = d - length(moon_at(t) - earth) / o.LIGHT / DAY
        at = moon_at(t)
        return pierce(at, at - earth if event == '経過' else earth - at)[0]
    if event == '影の経過':  # 衛星をかすめた光が、惑星に着くまでの時間だけ、前の衛星の位置を見る
        t = seen - length(m.states(moon, seen)[0]) / o.LIGHT / DAY
        at = moon_at(t)
        inside, spot = pierce(at, at)
        return np.where(inside > 0, np.minimum(inside, (spot * round_(earth - at)).sum(0) / length(earth - at) * radius), inside)
    t = d - length(body + m.states(moon, seen)[0] - earth) / o.LIGHT / DAY
    at = moon_at(t)
    # 食: 光は、惑星のそばを通ってから衛星に着く。その間に惑星が動く分だけ、衛星を戻して比べる
    late = length(m.states(moon, t)[0]) / o.LIGHT / DAY
    at = at + body - sunward(planet, t - late)
    return pierce(at, -at)[0]


rows = json.load(sys.stdin)
print('衛星        現象      数   時刻のずれ(秒): まん中の値  95%  最大     かすめる物の最大')
everything = {}
for moon, (planet, *_) in m.MOONS.items():
    for event in ('経過', '影の経過', '掩蔽', '食'):
        mine = [row for row in rows if row['kind'] == moon and row['event'] == event]
        if not mine:
            continue
        long = np.array([row['end'] - row['start'] for row in mine]) / 1000
        edges = np.array([[row['start'], row['end']] for row in mine]) / 1000
        sign = np.array([1, -1])  # 始まりでは負から正、終わりでは正から負へ変わる
        reach = max(1200.0, 0.3 * long.max())
        grid = np.linspace(-reach, reach, 241)
        t = edges[:, :, None] + grid
        d = t / DAY + 2440587.5 + 69.184 / DAY - o.J2000
        value = depth(planet, moon, event, d.ravel()).reshape(d.shape) * sign[None, :, None]
        gaps = np.full(edges.shape, np.nan)
        for i in range(len(mine)):
            for k in range(2):
                v = value[i, k]
                cross = np.flatnonzero((v[:-1] <= 0) & (v[1:] > 0))
                if len(cross):
                    at = grid[cross] + (grid[1] - grid[0]) * -v[cross] / (v[cross + 1] - v[cross])
                    gaps[i, k] = at[np.argmin(np.abs(at))]
        full = long > 0.5 * long.max()  # 惑星の端をかすめる現象では、少しの位置の違いで、時刻が大きく変わる
        off, edge = np.abs(gaps[full]).ravel(), np.abs(gaps[~full]).ravel()
        everything.setdefault(moon, []).extend(off[~np.isnan(off)])
        print(f"{moon:10s} {event:5s} {full.sum():5d} {np.nanmedian(off):14.0f} {np.nanpercentile(off, 95):8.0f} {np.nanmax(off):7.0f}"
              f"   {np.nanmax(edge) if np.isfinite(edge).any() else 0:10.0f} ({(~full).sum()}件、消えた物 {int(np.isnan(gaps).any(1).sum())}件)")
print()
for moon, off in everything.items():
    print(f'{moon:10s} まん中の値 {np.median(off):5.0f}秒  95% {np.percentile(off, 95):5.0f}秒  最大 {np.max(off):5.0f}秒  ({len(off)}か所)')
