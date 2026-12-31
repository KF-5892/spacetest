"""パリの建物の軒の高さ。フランス国土地理院(IGN)の測量 BD TOPO(2021年12月版)を、EUBUCCO v0.2 がまとめ直した表から読む

  高さは、地面から、建物のふちのいちばん高い所(軒や雨どい)まで。傾いた屋根は、その上に載る。初回に約220MBを取り寄せる
"""
import os
import re
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
import shapely
from pyproj import Transformer

from overture import Remote, ending
from sources import CACHE, fetch
from survey import clean, overlaps

BUCKET = 'https://s3.eubucco.com/eubucco/'
REGION = 'FR10'        # パリとまわりの県
SURVEY = 'gov-france'  # BD TOPO の値の印。表には、機械による推定値も入っている
METRES = 'EPSG:3035'


def rows(box):
    """box=(西, 南, 東, 北 単位は m)に重なる、測量された建物の表"""
    path = os.path.join(CACHE, f'eubucco-{REGION}.parquet')
    if os.path.exists(path):
        return pq.read_table(path)
    listing = fetch(f'{BUCKET}?list-type=2&prefix=v0.2/buildings/parquet/nuts_id={REGION}/').decode()
    key, size = re.search(r'<Key>([^<]*)</Key>.*?<Size>(\d+)</Size>', listing, re.S).groups()
    url, size = BUCKET + key, int(size)
    tail = ending(url, size)
    meta = pq.read_metadata(Remote(url, size, tail))
    column = {meta.schema.column(i).path: i for i in range(len(meta.schema.names))}
    west, south, east, north = box

    def near(number):
        edge = {side: meta.row_group(number).column(column['bbox.' + side]).statistics for side in ('xmin', 'xmax', 'ymin', 'ymax')}
        return edge['xmin'].min <= east and edge['xmax'].max >= west and edge['ymin'].min <= north and edge['ymax'].max >= south

    def one(number):
        table = pq.ParquetFile(Remote(url, size, tail), metadata=meta, pre_buffer=True).read_row_group(number, columns=['geometry', 'height', 'geometry_source', 'height_source'])
        return table.filter(pc.and_(pc.equal(table['geometry_source'], SURVEY), pc.equal(table['height_source'], SURVEY))).select(['geometry', 'height'])

    with ThreadPoolExecutor(8) as pool:
        table = pa.concat_tables(list(pool.map(one, filter(near, range(meta.num_row_groups)))))
    pq.write_table(table, path)
    return table


def eaves(plane, half):
    """測量された建物の外形(街の平面)と、軒の高さ"""
    table = rows(Transformer.from_crs('EPSG:4326', METRES, always_xy=True).transform_bounds(*plane.box(half)))
    back = Transformer.from_crs(METRES, 'EPSG:4326', always_xy=True)
    shapes = shapely.from_wkb(table.column('geometry').to_numpy(zero_copy_only=False))
    shapes = shapely.transform(shapes, lambda c: np.stack(plane.flat(*back.transform(c[:, 0], c[:, 1])), 1))
    edge = shapely.bounds(shapes)
    near = (edge[:, :2].max(1) < half) & (edge[:, 2:].min(1) > -half)
    return shapely.make_valid(shapes[near]), table.column('height').cast(pa.float64()).to_numpy()[near]


def match(shapes, plane, half):
    """地図の建物ごとの軒の高さ(分からない物は NaN)、それより高くはならない高さ、
    測量で高さの違う部分に分かれている建物の内わけ {番号: [(形, 軒の高さ)]}"""
    found, high = eaves(plane, half)
    area, size = shapely.area(shapes), shapely.area(found)
    i, j, shared = overlaps(shapes, found)
    cover = np.bincount(i, weights=shared, minlength=len(shapes)) / area
    # いちばん大きく重なる外形の高さを使う。広い外形のごく一部にすぎない物は、そのいちばん高い所とは限らないので、上限にだけ使う
    order = np.argsort(shared, kind='stable')
    best, gap = np.zeros(len(shapes), int), np.zeros(len(shapes))
    best[i[order]], gap[i[order]] = j[order], shared[order]
    most = np.where(cover > 0.5, high[best], np.inf)
    out = np.where((cover > 0.5) & (gap > 0.25 * size[best]), high[best], np.nan)
    # となりの建物の外形が、ずれて少し重なっているだけのものは除く
    other = (cover[i] > 0.7) & (shared > np.maximum(30, 0.08 * area[i])) & (shared > 0.6 * size[j]) & (np.abs(high[j] - out[i]) > 4)
    parts = {}
    for k in np.unique(i[other]):
        done, made = shapely.Polygon(), []
        for b in j[other & (i == k)]:
            shape = clean(shapely.intersection(shapes[k], found[b]).difference(done), 30)
            if not shape.is_empty:
                made.append((shape, high[b]))
                done = done.union(shape)
        rest = clean(shapes[k].difference(done), 10)
        if made and not rest.is_empty:
            parts[k] = [(rest, out[k]), *made]
    print(f'測量 {len(found)} 棟。軒の高さが分かる建物 {np.mean(~np.isnan(out)) * 100:.1f}%、高さの違う部分に分けた建物 {len(parts)} 棟')
    return out, most, parts
