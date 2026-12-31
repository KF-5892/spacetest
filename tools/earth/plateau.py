"""東京23区と川崎市の測量データ。国土交通省 PLATEAU の3D都市モデルから、建物の外形・高さ・足もとの標高・使い道を読む

  建物: FLATEAU(PLATEAU の2023年度版と、川崎市は2022年度版を、Pacific Spatial Solutions が表に直したもの)。初回に約600MBを取り寄せる
  屋根の面: indigo-lab/plateau-lod2-mvt(2020年度版の屋根の形を、地図タイルに直したもの)。先に EARTH_CACHE の中へ取り寄せておく
    git clone --depth 1 https://github.com/indigo-lab/plateau-lod2-mvt "$EARTH_CACHE/plateau-lod2-mvt"
"""
import math
import os
import re
import struct
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
import shapely

from sources import CACHE, cached, fetch

BUCKET = 'https://s3.us-west-2.amazonaws.com/us-west-2.opendata.source.coop'
FOLDER = 'pacificspatial/flateau/parquet/'
AREAS = ('131', '14130')  # 市区町村の番号の始まり。131 は東京23区、14130 は川崎市
ROOFS = os.path.join(CACHE, 'plateau-lod2-mvt', '16')
ZOOM = 1 << 16
COLUMNS = ['GEOM', 'measured_height', 'cal_height_m', 'cal_zmin_m', 'usage_code', 'class_code', 'cal_xmin', 'cal_xmax', 'cal_ymin', 'cal_ymax']
# 使い道の番号と、city.py での呼び名
USES = {'401': 'office', '402': 'retail', '403': 'hotel', '404': 'mall', '411': 'detached', '412': 'apartments', '413': 'shophouse', '414': 'mixed', '415': 'workhouse',
        '421': 'government', '422': 'school', '431': 'warehouse', '441': 'factory', '451': 'shed', '452': 'industrial', '453': 'government'}
OPEN = ('3003', '3004')  # 壁のない建物(駅のホームや駐輪場の屋根など)
STURDY = '3002'          # 堅ろう建物(鉄筋コンクリートなど)


def rows(box):
    """box=(西, 南, 東, 北) に重なる建物の表"""
    listing = ''.join(fetch(f'{BUCKET}/?list-type=2&prefix={FOLDER}{area}&max-keys=1000').decode() for area in AREAS)
    names = re.findall(r'<Key>([^<]*_building_lod0\.parquet)</Key>', listing)
    west, south, east, north = box

    def one(name):
        table = pq.read_table(pa.BufferReader(cached(f'{BUCKET}/{name}')), columns=COLUMNS)
        across = pc.and_(pc.less_equal(table['cal_xmin'], east), pc.greater_equal(table['cal_xmax'], west))
        along = pc.and_(pc.less_equal(table['cal_ymin'], north), pc.greater_equal(table['cal_ymax'], south))
        return table.filter(pc.and_(across, along))

    with ThreadPoolExecutor(6) as pool:
        return pa.concat_tables(list(pool.map(one, names)), promote_options='permissive')


def number(table, name):
    return table.column(name).to_numpy(zero_copy_only=False).astype(float)


def floors(plane, half):
    """建物の足もとの標高。[x, z, 標高(m)]"""
    table = rows(plane.box(half))
    lon = (number(table, 'cal_xmin') + number(table, 'cal_xmax')) / 2
    lat = (number(table, 'cal_ymin') + number(table, 'cal_ymax')) / 2
    x, z = plane.flat(lon, lat)
    return x, z, number(table, 'cal_zmin_m')


def buildings(plane, half):
    """建物の一覧。shape=外形, peak=いちばん高い所, roof=屋根の高さの中央値, use=使い道, open=壁がない, sturdy=堅ろう"""
    table = rows(plane.box(half))
    shapes = shapely.force_2d(shapely.from_wkb(table.column('GEOM').to_numpy(zero_copy_only=False)))
    shapes = shapely.transform(shapes, lambda c: np.stack(plane.flat(c[:, 0], c[:, 1]), 1))
    kinds = np.array([k or '' for k in table.column('class_code').to_pylist()])
    peak, roof = number(table, 'measured_height'), number(table, 'cal_height_m')
    # 高さを測れなかった建物には、仮の 3m が入っている
    roof = np.where(np.isnan(peak), np.nan, np.minimum(roof, peak))
    return {
        'shape': shapely.make_valid(shapes), 'peak': peak, 'roof': roof,
        'use': np.array([USES.get(u or '', '') for u in table.column('usage_code').to_pylist()], dtype=object),
        'open': np.isin(kinds, OPEN), 'sturdy': kinds == STURDY,
    }


# ---- 屋根の面の地図タイル(Mapbox Vector Tile) ----------------------------
def number_at(data, at):
    value = shift = 0
    while True:
        byte = data[at]
        at += 1
        value |= (byte & 127) << shift
        if byte < 128:
            return value, at
        shift += 7


def fields(data, at, end):
    """[番号, 値] の並び。値は、整数か (始まり, 終わり)"""
    while at < end:
        key, at = number_at(data, at)
        kind = key & 7
        if kind == 0:
            value, at = number_at(data, at)
            yield key >> 3, value
            continue
        size = {1: 8, 5: 4}.get(kind)
        if size is None:
            size, at = number_at(data, at)
        yield key >> 3, (at, at + size)
        at += size


def numbers(data, at, end):
    out = []
    while at < end:
        value, at = number_at(data, at)
        out.append(value)
    return out


def signed(n):
    return (n >> 1) ^ -(n & 1)


def value_of(data, span):
    for kind, at in fields(data, *span):
        if kind == 3:
            return struct.unpack('<d', data[at[0]:at[1]])[0]
        if kind == 2:
            return struct.unpack('<f', data[at[0]:at[1]])[0]
        return signed(at) if kind == 6 else at if isinstance(at, int) else 0
    return 0


def tile(at):
    """1枚の中の面。[番号, 高さ, 輪の一覧]。位置はタイルの番号の単位"""
    x, y = at
    path = os.path.join(ROOFS, str(x), f'{y}.pbf')
    if not os.path.exists(path):
        return []
    with open(path, 'rb') as f:
        data = f.read()
    out = []
    for kind, layer in fields(data, 0, len(data)):
        if kind != 3:
            continue
        features, values, extent = [], [], 4096
        for part, span in fields(data, *layer):
            if part == 2:
                features.append(span)
            elif part == 4:
                values.append(value_of(data, span))
            elif part == 5:
                extent = span
        for span in features:
            name, tags, path_ = 0, [], []
            for part, v in fields(data, *span):
                if part == 1:
                    name = v
                elif part == 2:
                    tags = numbers(data, *v)
                elif part == 4:
                    path_ = numbers(data, *v)
            rings, px, py, i = [], 0, 0, 0
            while i < len(path_):
                order, i = path_[i], i + 1
                if order & 7 == 7:
                    continue
                for _ in range(order >> 3):
                    px += signed(path_[i])
                    py += signed(path_[i + 1])
                    i += 2
                    if order & 7 == 1:
                        rings.append([])
                    rings[-1].append((x + px / extent, y + py / extent))
            if len(tags) > 1:
                out.append((name, float(values[tags[1]]), rings))
    return out


def polygon(rings):
    """外側の輪と穴は、回る向きで見分ける"""
    groups = []
    for ring in rings:
        if len(ring) < 3:
            continue
        turn = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(ring, ring[1:] + ring[:1]))
        if turn > 0 or not groups:
            groups.append((ring, []))
        else:
            groups[-1][1].append(ring)
    return shapely.MultiPolygon(groups) if groups else None


def faces(plane, half):
    """屋根の面と、その高さ(地面から)。屋根の形が測られていない建物では、外形と、いちばん高い所の高さ"""
    if not os.path.isdir(ROOFS):
        raise SystemExit(f'屋根の面のデータがありません。先に取り寄せてください:\n  git clone --depth 1 https://github.com/indigo-lab/plateau-lod2-mvt "{os.path.dirname(ROOFS)}"')
    west, south, east, north = plane.box(half)
    column = lambda lon: int((lon + 180) / 360 * ZOOM)
    row = lambda lat: int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * ZOOM)
    tiles = [(x, y) for x in range(column(west), column(east) + 1) for y in range(row(north), row(south) + 1)]
    with ProcessPoolExecutor(4) as pool:
        found = [f for part in pool.map(tile, tiles, chunksize=20) for f in part]
    shapes = np.array([polygon(f[2]) for f in found], dtype=object)
    names, heights = np.array([f[0] for f in found]), np.array([f[1] for f in found])
    good = np.array([s is not None for s in shapes])
    shapes, names, heights = shapes[good], names[good], heights[good]

    def flat(c):
        lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * c[:, 1] / ZOOM))))
        return np.stack(plane.flat(c[:, 0] / ZOOM * 360 - 180, lat), 1)

    shapes = shapely.make_valid(shapely.transform(shapes, flat))
    # タイルの境で切れた面は、同じ番号どうしをつなぐ
    order = np.argsort(names, kind='stable')
    shapes, names, heights = shapes[order], names[order], heights[order]
    start = np.flatnonzero(np.concatenate([[True], names[1:] != names[:-1]]))
    count = np.diff(np.append(start, len(names)))
    whole = shapes[start].copy()
    for k in np.flatnonzero(count > 1):
        whole[k] = shapely.union_all(shapes[start[k]:start[k] + count[k]])
    return whole, heights[start]
