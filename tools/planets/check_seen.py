"""アプリの「地球から見た惑星」の計算(src/sky/seen.ts・nights.ts と src/ui/skyball.ts)を、天文計算の道具 Skyfield(天体暦 DE421)と比べる。

  pip install skyfield skyfield-data
  node check_seen.mjs 2002 2027 300 | python check_seen.py [惑星,…]

現象の決め方は、国立天文台の暦にそろえる。合・衝・矩は視黄経の差、留は視赤経、最大離角は太陽との間の角度。
円盤の向きと、土星の輪が真横になる日は、国際天文学連合の2015年の自転の要素を、ここに書き写して求める。
"""
import json
import sys
import warnings
from datetime import datetime, timedelta, timezone

import numpy as np

warnings.filterwarnings('ignore')
import skyfield_data  # noqa: E402
from skyfield import almanac  # noqa: E402
from skyfield.api import Loader, wgs84  # noqa: E402
from skyfield.framelib import ecliptic_frame  # noqa: E402
from skyfield.searchlib import find_discrete, find_maxima, find_minima  # noqa: E402

load = Loader(skyfield_data.get_skyfield_data_path(), expire=False, verbose=False)
eph, ts = load('de421.bsp'), load.timescale(builtin=True)
earth, sun = eph['earth'], eph['sun']
BODY = {'sun': sun, 'moon': eph['moon'], 'mercury': eph['mercury'], 'venus': eph['venus'], 'mars': eph['mars'],
        **{name: eph[f'{name} barycenter'] for name in ('jupiter', 'saturn', 'uranus', 'neptune')}}
RADIUS = {'sun': 695700, 'moon': 1737.4, 'mercury': 2440.53, 'venus': 6051.8, 'mars': 3396.19, 'jupiter': 71492, 'saturn': 60268, 'uranus': 25559, 'neptune': 24764}
AU = 149597870.7
DAY = 86400e3
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
when = lambda ms: ts.from_datetime(EPOCH + timedelta(milliseconds=ms))
stamp = lambda t: t.utc_datetime().timestamp() * 1000
text = lambda ms: (EPOCH + timedelta(milliseconds=ms)).strftime('%Y-%m-%d %H:%M')
wrap = lambda x: (x + 540) % 360 - 180

seen = lambda name, t: earth.at(t).observe(BODY[name]).apparent()
lon = lambda name, t: seen(name, t).frame_latlon(ecliptic_frame)[1].degrees
ra = lambda name, t: seen(name, t).radec('date')[0].hours * 15
apart = lambda a, b, t: seen(a, t).separation_from(seen(b, t)).degrees

# 自転の軸の赤経と、100年での変化、赤緯と、100年での変化、本初子午線の角度と、1日の回転(度)、赤道の半径に対する極の半径、緯度を表面に垂直な向きで測るか
SPIN = {'mercury': (281.0103, -0.0328, 61.4155, -0.0049, 329.5988, 6.1385108, 1, False), 'venus': (272.76, 0, 67.16, 0, 160.20, -1.4813688, 1, False),
        'mars': (317.681, -0.106, 52.887, -0.061, 176.630, 350.89198226, 3376.20 / 3396.19, False),
        'jupiter': (268.056595, -0.006499, 64.495303, 0.002413, 284.95, 870.536, 66854 / 71492, True), 'saturn': (40.589, -0.036, 83.537, -0.004, 38.90, 810.7939024, 54364 / 60268, True),
        'uranus': (257.311, 0, -15.175, 0, 203.81, -501.1600928, 24973 / 25559, True), 'neptune': (299.36, 0, 43.46, 0, 249.978, 541.1397757, 24341 / 24764, True)}


def pose(kind, t):
    """地球から見た円盤の真ん中の、緯度と東経、北極の位置角(天の北から東へ)、中心から測った緯度(土星では、輪の傾き)"""
    body = earth.at(t).observe(BODY[kind])
    x, y, z = body.position.au
    up, side = np.arctan2(z, np.hypot(x, y)), np.arctan2(y, x)
    days = t.tdb - 2451545.0 - body.light_time
    a0, a1, d0, d1, w0, w1, flat, graphic = SPIN[kind]
    a, d, w = np.radians(a0 + a1 * days / 36525), np.radians(d0 + d1 * days / 36525), w0 + w1 * days
    if kind == 'neptune':
        n = np.radians(357.85 + 52.316 * days / 36525)
        a, d, w = a + np.radians(0.70 * np.sin(n)), d - np.radians(0.51 * np.cos(n)), w - 0.48 * np.sin(n)
    if kind == 'mercury':
        w += sum(k * np.sin(np.radians((n + 1) * (174.7910857 + 4.092335 * days))) for n, k in enumerate((0.01067257, -0.00112309, -0.00011040, -0.00002539, -0.00000571)))
    pole, node = np.array([np.cos(d) * np.cos(a), np.cos(d) * np.sin(a), np.sin(d)]), np.array([-np.sin(a), np.cos(a), 0 * a])
    back = -np.array([x, y, z])  # 天体から見た地球
    lat = np.degrees(np.arcsin((back * pole).sum(0) / np.sqrt((back * back).sum(0))))
    east = wrap(np.degrees(np.arctan2((back * np.cross(pole, node, axis=0)).sum(0), (back * node).sum(0))) - w)
    tilt = np.degrees(np.arctan2(np.cos(d) * np.sin(a - side), np.sin(d) * np.cos(up) - np.cos(d) * np.sin(up) * np.cos(a - side)))
    return np.degrees(np.arctan(np.tan(np.radians(lat)) / flat ** 2)) if graphic else lat, east, tilt, lat


def libration(t):
    """月の円盤の真ん中の、緯度と東経。月の自転の小さなゆれ(約0.02度)を除いた、光学的な秤動"""
    T = (t.tdb - 2451545.0) / 36525
    arg, node, lean = 93.2720950 + 483202.0175233 * T - 0.0036539 * T * T, 125.0445479 - 1934.1362891 * T + 0.0020754 * T * T, np.radians(1.54242)
    lat, lon, _ = seen('moon', t).frame_latlon(ecliptic_frame)
    w, b = np.radians(lon.degrees - node), lat.radians
    east = np.degrees(np.arctan2(np.sin(w) * np.cos(b) * np.cos(lean) - np.sin(b) * np.sin(lean), np.cos(w) * np.cos(b))) - arg
    return np.degrees(np.arcsin(-np.sin(w) * np.cos(b) * np.sin(lean) - np.sin(b) * np.cos(lean))), wrap(east)


def found(f, step, t0, t1):
    f.step_days = step
    return [(stamp(t), y) for t, y in zip(*find_discrete(t0, t1, f))]


def least(f, step, t0, t1, most=False):
    f.step_days = step
    return [(stamp(t), v) for t, v in zip(*(find_maxima if most else find_minima)(t0, t1, f, epsilon=1 / 86400))]


def reference(kind, t0, t1):
    """kind の現象。(名前, 日時, 値)"""
    rows = []
    lead = lambda t: wrap(lon(kind, t) - lon('sun', t))
    quarter = {'moon': 3, 'mercury': 4}.get(kind, 20)
    names = {'moon': ['新月', '上弦', '満月', '下弦'], 'mercury': ['合', None, None, None], 'venus': ['合', None, None, None]}.get(kind, ['合', '東矩', '衝', '西矩'])
    for n, name in enumerate(names):
        if name:
            side = lambda t, n=n: (np.floor(wrap(lead(t) - 90 * n) / 180) + 1).astype(int)  # 負なら0、正なら1。反対側の折り返しは、あとで除く
            for at, _ in found(side, quarter, t0, t1):
                if abs(wrap(lead(when(at)) - 90 * n)) < 1:
                    near = kind in ('mercury', 'venus') and seen(kind, when(at)).distance().au < 0.95
                    rows.append((('内合' if near else '外合') if name == '合' and len(names) == 4 and not names[1] else name, at, None))
    if kind == 'moon':
        return rows
    drift = lambda t: (wrap(ra(kind, ts.tt_jd(t.tt + 0.1)) - ra(kind, ts.tt_jd(t.tt - 0.1))) < 0).astype(int)
    rows += [('留', at, int(back)) for at, back in found(drift, 4 if kind == 'mercury' else 10, t0, t1)]
    if kind in ('mercury', 'venus'):
        for at, value in least(lambda t: apart(kind, 'sun', t), 5 if kind == 'mercury' else 20, t0, t1, True):
            rows.append(('東方最大離角' if lead(when(at)) > 0 else '西方最大離角', at, value))
        for name, at, _ in list(rows):  # 内合のころ、縁が太陽に触れるか
            if name == '内合':
                low = min(least(lambda t: apart(kind, 'sun', t), 0.2, when(at - DAY), when(at + DAY)), key=lambda row: row[1])
                reach = lambda t: np.degrees(np.arcsin(RADIUS['sun'] / seen('sun', t).distance().km) + np.arcsin(RADIUS[kind] / seen(kind, t).distance().km))
                if low[1] < reach(when(low[0])):
                    touch = found(lambda t: (apart(kind, 'sun', t) < reach(t)).astype(int), 0.02, when(low[0] - DAY / 2), when(low[0] + DAY / 2))
                    rows.append(('日面通過', low[0], (low[1] * 60, [at for at, _ in touch])))
    if kind == 'mars':
        rows += [('最接近', at, value) for at, value in least(lambda t: seen(kind, t).distance().au, 20, t0, t1) if abs(lead(when(at))) > 90]
    if kind == 'saturn':
        rows += [('輪が真横', at, None) for at, _ in found(lambda t: (pose(kind, t)[3] > 0).astype(int), 5, t0, t1)]
    for other in BODY:
        if other not in ('sun', 'moon', kind):
            for at, value in least(lambda t: apart(kind, other, t), 2 if 'mercury' in (kind, other) else 5, t0, t1):
                if value < 1.5 and apart(kind, 'sun', when(at)) > 12:
                    rows.append(('並ぶ', at, (other, value)))
    return rows


def main():
    data = json.load(sys.stdin)
    only = sys.argv[1].split(',') if len(sys.argv) > 1 else list(data['events'])
    t0, t1 = when(data['first']), when(data['last'])
    print('天体     現象          件数  時刻のずれ(時間) 中央 / 最大   値のずれの最大')
    for kind in only:
        mine = data['events'][kind]
        used, gaps, lost = set(), {}, []
        for name, at, value in reference(kind, t0, t1):
            near = [i for i, e in enumerate(mine) if e['name'] == name and abs(e['date'] - at) < 3 * DAY and i not in used
                    and (name != '留' or e['back'] == bool(value)) and (name != '並ぶ' or e['other'] == value[0])]
            if not near:
                lost.append(f'{name} {text(at)}')
                continue
            i = min(near, key=lambda i: abs(mine[i]['date'] - at))
            used.add(i)
            e = mine[i]
            off = abs(e['value'] - (value[0] if name == '日面通過' else value[1] if name == '並ぶ' else value)) if 'value' in e else 0
            if name == '日面通過':
                off = (off, max(abs(a - b) for a, b in zip(e['span'], value[1])) / 60e3)
                print(f'    {kind} 日面通過 {text(at)} 始まりと終わりのずれ {off[1]:.1f}分、中心からの角度のずれ {off[0]:.2f}分角')
                off = off[0]
            gaps.setdefault(name, []).append((abs(e['date'] - at) / 3600e3, off))
        for name, rows in gaps.items():
            hours = [row[0] for row in rows]
            print(f'{kind:8s} {name:8s} {len(rows):6d} {np.median(hours):12.2f} {max(hours):8.2f} {max(row[1] for row in rows):14.4f}')
        extra = [f"{e['name']} {text(e['date'])} {e.get('other', '')} {e.get('value', '')}" for i, e in enumerate(mine) if i not in used and e['name'] != '最大光度']
        if lost or extra:
            print(f'    {kind} 抜け {lost[:6]} {len(lost)}件、余分 {extra[:6]} {len(extra)}件')
        bright = [text(e['date']) for e in mine if e['name'] == '最大光度']
        if bright:
            print(f'    {kind} 最大光度 {bright[:6]}')
    # 円盤の向き
    turns = {}
    for row in data['poses'] if len(sys.argv) < 2 else []:
        kind, t = row['kind'], when(row['date'])
        lat, east, *rest = libration(t) if kind == 'moon' else pose(kind, t)
        gap = [abs(row['lat'] - lat), abs(wrap(row['lon'] - east)), abs(wrap(row['tilt'] - rest[0])) if rest else 0]
        turns[kind] = np.maximum(turns.get(kind, 0), gap)
    for kind, gap in turns.items():
        print(f'{kind:8s} 円盤の真ん中の緯度・経度、北極の向きのずれ(度) ' + ' / '.join(f'{one:.3f}' for one in gap))
    # 出・南中・入の時刻と、高さ・方位
    worst = {}
    for night in data['nights'] if len(sys.argv) < 2 else []:
        place = night['place']
        there = earth + wgs84.latlon(place['lat'], place['lon'])
        t = when(night['date'])
        begin, end = when(night['noon']), when(night['noon'] + DAY)
        for name, row in night['bodies'].items():
            kept = worst.setdefault(name, {})
            keep = lambda key, gap, note: kept.__setitem__(key, max(kept.get(key, (0, '')), (gap, note)))
            high, turn, far = there.at(t).observe(BODY[name]).apparent().altaz(pressure_mbar=0)
            keep('高さ(度)', abs(high.degrees - row['see']), place['id'])
            keep('方位×cos高さ(度)', abs(wrap(turn.degrees - row['turn'])) * np.cos(high.radians), place['id'])
            edge = -50 / 60 if name == 'sun' else -34 / 60
            for key, search in (('rise', almanac.find_risings), ('set', almanac.find_settings)):
                times, real = search(there, BODY[name], begin, end, horizon_degrees=edge)
                times = [stamp(at) for at, ok in zip(times, real) if ok]
                if bool(times) != (row[key] is not None):
                    keep(f'{key} の有無', 1, f"{place['id']} {text(night['noon'])}")
                elif times:
                    keep(f'{key}(分)', min(abs(at - row[key]) for at in times) / 60e3, f"{place['id']} {text(night['noon'])}")
            if name != 'sun':
                lit = almanac.fraction_illuminated(eph, {'moon': 'moon'}.get(name, name if name in ('mercury', 'venus', 'mars') else f'{name} barycenter'), t)
                keep('光る割合', abs(lit - row['lit']), text(night['date']))
    for name, rows in worst.items():
        print(name, '、'.join(f'{key} {gap:.3f} ({note})' for key, (gap, note) in rows.items()))


main()
