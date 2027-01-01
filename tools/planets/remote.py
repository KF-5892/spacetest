"""公開されている大きな地図(TIFF)から、必要な行だけを取り寄せて縮める。

米国地質調査所(USGS)の惑星地図は、1枚が数百MBから数十GBある。圧縮も升目もない TIFF なので、
行の位置を見出しから求め、HTTP の範囲指定で必要な行だけを読む。
"""
import os
import struct
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests

USGS = 'https://asc-pds-services.s3.us-west-2.amazonaws.com/mosaic/'
VENUS_BASE = 800  # 金星の標高の地図は、半径6,051.0 kmの球からの高さ。ほかの資料に合わせ、平均の半径6,051.8 kmからの高さに直すときに引く(m)
LOCAL = os.environ.get('PLANET_SOURCE', '')  # 元のファイルを先に取り寄せてあれば、その置き場所。なければ、必要な行だけを取り寄せる
CACHE = os.environ.get('PLANET_CACHE', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cache'))

# TIFF の見出しに出てくる、値の種類。番号ごとの、numpy での型
KINDS = {1: 'u1', 3: 'u2', 4: 'u4', 6: 'i1', 8: 'i2', 9: 'i4', 11: 'f4', 12: 'f8', 16: 'u8', 17: 'i8', 18: 'u8'}

local = threading.local()


def fetch(url, start=None, count=None):
    here = os.path.join(LOCAL, os.path.basename(url))
    if LOCAL and os.path.exists(here):
        with open(here, 'rb') as file:
            file.seek(start or 0)
            return file.read() if count is None else file.read(count)
    if not hasattr(local, 'session'):
        local.session = requests.Session()
    headers = {} if start is None else {'Range': f'bytes={start}-{start + count - 1}'}
    for wait in (1, 3, 9, 0):
        try:
            reply = local.session.get(url, headers=headers, timeout=60)
            if reply.ok and (count is None or len(reply.content) == count):
                return reply.content
            trouble = reply.status_code
        except requests.RequestException as error:
            trouble = error
        time.sleep(wait)
    raise IOError(f'{url} [{start}]: {trouble}')


def cached(name, make):
    """作るのに時間のかかる配列を、ファイルに取っておく"""
    path = os.path.join(CACHE, name + '.npz')
    if not os.path.exists(path):
        os.makedirs(CACHE, exist_ok=True)
        np.savez_compressed(path + '.part.npz', **make())
        os.replace(path + '.part.npz', path)
    with np.load(path) as saved:
        return dict(saved)


class Map:
    """圧縮なしの TIFF / BigTIFF。1枚目の画像だけを読む"""

    def __init__(self, url):
        self.url = url
        head = fetch(url, 0, 16)
        self.order = '<' if head[:2] == b'II' else '>'
        big = struct.unpack(self.order + 'H', head[2:4])[0] == 43
        word, short = (self.order + 'Q', self.order + 'Q') if big else (self.order + 'I', self.order + 'H')
        at = struct.unpack(word, head[8:16] if big else head[4:8])[0]
        width = struct.calcsize(short)
        entries = struct.unpack(short, fetch(url, at, width))[0]
        step, inline = (20, 12) if big else (12, 8)
        table = fetch(url, at + width, entries * step)
        self.tags = {}
        for k in range(entries):
            row = table[k * step:(k + 1) * step]
            tag, kind = struct.unpack(self.order + 'HH', row[:4])
            number = struct.unpack(word, row[4:inline])[0]
            field = row[inline:]
            dtype = np.dtype(self.order + KINDS[kind]) if kind in KINDS else np.dtype('S1')
            if dtype.itemsize * number > len(field):
                field = fetch(url, struct.unpack(word, field)[0], dtype.itemsize * number)
            value = np.frombuffer(field[:dtype.itemsize * number], dtype)
            self.tags[tag] = value.tobytes().rstrip(b'\0').decode('latin1') if kind == 2 else value
        one = lambda tag, default: int(self.tags[tag][0]) if tag in self.tags else default
        self.width, self.height, self.bands = one(256, 0), one(257, 0), one(277, 1)
        self.strip, self.apart = one(278, self.height), one(284, 1) == 2 # apart: 色ごとに分けて入っているか
        self.dtype = np.dtype(f"{self.order}{'uif'[one(339, 1) - 1]}{one(258, 8) // 8}")
        self.nodata = float(self.tags[42113]) if 42113 in self.tags else None
        if one(259, 1) != 1 or 273 not in self.tags:
            raise ValueError(f'圧縮されているか、升目に分かれている: {url}')

    def rows(self, first, count, band=0):
        """first から count 行ぶん。色ごとに分かれていれば(行, 列)、混ざっていれば(行, 列, 色)"""
        across = self.width * (1 if self.apart else self.bands) * self.dtype.itemsize
        base = band * -(-self.height // self.strip)
        place = lambda row: int(self.tags[273][base + row // self.strip]) + row % self.strip * across
        parts = []
        row = first
        while row < first + count:
            end = row + 1
            while end < first + count and place(end) == place(row) + (end - row) * across:
                end += 1  # ファイルの中でも続いている行は、まとめて読む
            parts.append(fetch(self.url, place(row), (end - row) * across))
            row = end
        data = np.frombuffer(b''.join(parts), self.dtype)
        return data.reshape(count, self.width) if self.apart or self.bands == 1 else data.reshape(count, self.width, self.bands)

    def valid(self, data):
        good = np.isfinite(data)
        if self.nodata is not None:
            good &= data != self.nodata
        if self.dtype == np.int16:
            good &= data > -32753  # ISIS の特別な値(欠け、明るすぎ、暗すぎ)
        return good

    def shrink(self, wide, tall, most=4, workers=24):
        """(tall, wide, 色)へ縮める。1行ぶんを作るのに、まん中の most 行までを読んで平均する。戻り値は、値と、値のあった割合"""
        if self.width < wide or self.height < tall:
            return self.stretch(wide, tall)
        cut = np.linspace(0, self.width, wide + 1).round().astype(int)
        edges = np.linspace(0, self.height, tall + 1)
        planes = self.bands if self.apart else 1
        total = np.zeros((tall, wide, self.bands), np.float64)
        known = np.zeros_like(total)

        def line(job):
            i, band = divmod(job, planes)
            count = max(1, min(most, int(edges[i + 1] - edges[i])))
            first = min(self.height - count, int((edges[i] + edges[i + 1] - count) / 2 + 0.5))
            data = self.rows(first, count, band).astype(np.float64)
            good = self.valid(data)
            add = lambda a: np.add.reduceat(a.sum(0), cut[:-1], axis=0)
            return i, slice(band, band + 1) if self.apart else slice(None), count, add(np.where(good, data, 0)), add(good.astype(np.float64))

        with ThreadPoolExecutor(workers) as pool:
            for i, band, count, value, good in pool.map(line, range(tall * planes)):
                shape = (wide, -1)
                total[i, :, band] = value.reshape(shape)
                known[i, :, band] = good.reshape(shape) / (count * np.diff(cut)[:, None])
        spans = np.diff(cut)[None, :, None]
        counts = np.maximum(1, np.minimum(most, np.diff(edges).astype(int)))[:, None, None]
        return (total / np.maximum(known * counts * spans, 1e-9)).astype(np.float32), known.astype(np.float32)

    def stretch(self, wide, tall):
        """元のほうが粗いときは、まわりの4点から補って (tall, wide, 色)へ広げる。東西の端はつながっている"""
        planes = self.bands if self.apart else 1
        data = np.concatenate([self.rows(0, self.height, band).reshape(self.height, self.width, -1) for band in range(planes)], 2).astype(np.float32)
        good = self.valid(data).astype(np.float32)
        x = (np.arange(wide) + 0.5) * self.width / wide - 0.5
        y = np.clip((np.arange(tall) + 0.5) * self.height / tall - 0.5, 0, self.height - 1)
        left, top = np.floor(x).astype(int), np.minimum(y.astype(int), self.height - 2)
        across, down = (x - left)[None, :, None].astype(np.float32), (y - top)[:, None, None].astype(np.float32)

        def spread(a):
            along = a[:, left % self.width] * (1 - across) + a[:, (left + 1) % self.width] * across
            return along[top] * (1 - down) + along[top + 1] * down
        known = spread(good)
        return spread(np.where(good > 0, data, 0)) / np.maximum(known, 1e-9), known
