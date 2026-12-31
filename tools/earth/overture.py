"""Overture Maps(OpenStreetMap などをまとめた地図データ)から、範囲に入る物だけを取り出す"""
import io
import json
import os
import re
from concurrent.futures import ThreadPoolExecutor

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from sources import CACHE, fetch

BASE = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/'
RELEASE = '2026-12-16.0'


class Remote(io.RawIOBase):
    """必要な所だけを取り寄せるファイル。末尾(目次)は、先に持っておく"""

    def __init__(self, url, size, tail):
        self.url, self.size, self.tail, self.at = url, size, tail, 0

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.at

    def seek(self, offset, whence=0):
        self.at = [0, self.at, self.size][whence] + offset
        return self.at

    def read(self, n=-1):
        n = self.size - self.at if n is None or n < 0 else min(n, self.size - self.at)
        if n <= 0:
            return b''
        start, self.at = self.at, self.at + n
        inside = start - (self.size - len(self.tail))
        return self.tail[inside:inside + n] if inside >= 0 else fetch(self.url, start, start + n - 1)

    def readall(self):
        return self.read()


def ending(url, size):
    """parquet の末尾の、目次を含む部分"""
    tail = fetch(url, max(0, size - 65536), size - 1)
    foot = int.from_bytes(tail[-8:-4], 'little') + 8
    return tail if foot <= len(tail) else fetch(url, size - foot, size - 1)


def groups(theme, kind):
    """ファイルの中の、行のまとまりの一覧。[ファイル, 大きさ, 番号, 西, 東, 南, 北, 目次の大きさ]"""
    path = os.path.join(CACHE, f'index-{RELEASE}-{theme}-{kind}.json')
    if os.path.exists(path):
        with open(path) as f:
            return json.load(f)
    listing = fetch(f'{BASE}?list-type=2&prefix=release/{RELEASE}/theme={theme}/type={kind}/').decode()
    files = [(key, int(size)) for key, size in re.findall(r'<Key>([^<]*)</Key>.*?<Size>(\d+)</Size>', listing, re.S)]

    def one(file):
        key, size = file
        tail = ending(BASE + key, size)
        meta = pq.read_metadata(Remote(BASE + key, size, tail))
        column = {meta.schema.column(i).path: i for i in range(len(meta.schema.names))}
        rows = []
        for g in range(meta.num_row_groups):
            edge = {side: meta.row_group(g).column(column['bbox.' + side]).statistics for side in ('xmin', 'xmax', 'ymin', 'ymax')}
            rows.append([key, size, g, edge['xmin'].min, edge['xmax'].max, edge['ymin'].min, edge['ymax'].max, len(tail)])
        return rows

    with ThreadPoolExecutor(32) as pool:
        rows = [row for file in pool.map(one, files) for row in file]
    os.makedirs(CACHE, exist_ok=True)
    with open(path, 'w') as f:
        json.dump(rows, f)
    return rows


def query(theme, kind, box, columns, name):
    """box=(西, 南, 東, 北) に重なる行。name を付けて貯めておき、次からはそれを使う"""
    path = os.path.join(CACHE, f'{name}-{kind}.parquet')
    if os.path.exists(path):
        return pq.read_table(path)
    west, south, east, north = box
    hit = [g for g in groups(theme, kind) if g[3] <= east and g[4] >= west and g[5] <= north and g[6] >= south]

    def one(group):
        key, size, number, foot = group[0], group[1], group[2], group[7]
        file = pq.ParquetFile(Remote(BASE + key, size, fetch(BASE + key, size - foot, size - 1)), pre_buffer=True)
        table = file.read_row_group(number, columns=[*columns, 'bbox'])
        b = table.column('bbox').combine_chunks()
        across = pc.and_(pc.less_equal(b.field('xmin'), east), pc.greater_equal(b.field('xmax'), west))
        along = pc.and_(pc.less_equal(b.field('ymin'), north), pc.greater_equal(b.field('ymax'), south))
        return table.filter(pc.and_(across, along))

    with ThreadPoolExecutor(8) as pool:
        table = pa.concat_tables(list(pool.map(one, hit)), promote_options='default')
    pq.write_table(table, path)
    print(f'{name} {kind}: {table.num_rows} 件')
    return table
