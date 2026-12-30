"""街のデータ。Overture Maps から、1km 四方ごとの小さなファイルを作る(ground.py を先に実行しておく)

  python city.py tokyo

  tiles.bin   1km 四方ごとのデータをつないだもの。中身の並びは src/world/city/tile.ts の読み方に合わせる
  tall.bin    高い建物。遠くからも見えるので、街全体で1つにまとめる
  city.json   tiles.bin のどこに、どの1km 四方があるか。屋根の色の一覧

座標は x=東, z=南。長さは STEP(m)を単位とする整数で持つ
"""
import json
import os
import sys

import numpy as np
import shapely
from scipy.cluster.vq import kmeans2
from shapely.geometry import box as rectangle

import buildings
import ground
import overture
import roads
import sentinel
from places import PLACES, Plane
from sources import CACHE, OUT

HALF = 7            # 中心から、1km 四方をいくつぶん作るか
WIDE = 12800        # 高い建物は、この範囲まで
TALL = 28           # これ以上の高さの建物を、tall.bin に入れる
STEP = 0.2
LEAST = 10          # これより狭い建物は省く(m²)

BUILDING = ['geometry', 'height', 'num_floors', 'min_height', 'min_floor', 'roof_shape', 'roof_height', 'roof_direction', 'roof_orientation', 'facade_color', 'facade_material',
            'subtype', 'class', 'is_underground', 'level']
AREA = ['geometry', 'subtype', 'class', 'names']

# 建物の見た目の種類(src/world/city/facade.ts と同じ番号)
HOUSE, SHOP, FLATS, OFFICE, GLASS, MASONRY, STONE, SHED, MONUMENT, CANOPY = range(10)
ROOFS = {'flat': 0, 'hipped': 1, 'half_hipped': 1, 'gabled': 2, 'saltbox': 2, 'gambrel': 2, 'mansard': 3, 'dome': 4, 'onion': 5, 'skillion': 6, 'round': 7, 'pyramidal': 8, 'sawtooth': 0}
RESIDENTIAL = {'house', 'detached', 'semidetached_house', 'terrace', 'apartments', 'residential', 'dormitory', 'bungalow'}
WORK = {'commercial', 'office', 'retail', 'public', 'civic', 'hotel', 'hospital', 'government', 'university', 'supermarket'}
SACRED = {'church', 'cathedral', 'chapel', 'temple', 'shrine', 'monastery', 'mosque', 'synagogue', 'religious'}
SHEDS = {'industrial', 'warehouse', 'hangar', 'garage', 'garages', 'shed', 'storage_tank', 'factory', 'train_station', 'parking', 'service', 'manufacture'}


class Bytes:
    """同じ種類の数を1列に並べてから縮めると、小さくなる"""

    def __init__(self, count):
        self.lanes = [bytearray() for _ in range(count)]

    def whole(self, lane, n):
        out = self.lanes[lane]
        n = int(n)
        while n > 127:
            out.append(n & 127 | 128)
            n >>= 7
        out.append(n)

    def signed(self, lane, n):
        n = int(n)
        self.whole(lane, n << 1 if n >= 0 else (-n << 1) - 1)

    def byte(self, lane, n):
        self.lanes[lane].append(int(n))

    def path(self, lane, points, last=(0, 0)):
        """点の列を、前の点との差で書く。戻り値は最後の点"""
        px, pz = last
        for x, z in points:
            self.signed(lane, x - px)
            self.signed(lane, z - pz)
            px, pz = x, z
        return px, pz

    def done(self):
        head = np.array([len(lane) for lane in self.lanes], '<u4').tobytes()
        return head + b''.join(bytes(lane) for lane in self.lanes)


def words(table, name):
    return np.array([w or '' for w in table.column(name).to_pylist()], dtype=object)


def interleave(x, z):
    """近い物どうしが、近い番号になる並べ方"""
    def spread(v):
        v = v.astype(np.uint64)
        for shift, mask in ((8, 0x00FF00FF), (4, 0x0F0F0F0F), (2, 0x33333333), (1, 0x55555555)):
            v = (v | (v << np.uint64(shift))) & np.uint64(mask)
        return v
    return spread(x) | (spread(z) << np.uint64(1))


def colour565(text):
    text = text.lstrip('#')
    if len(text) == 3:
        text = ''.join(c * 2 for c in text)
    try:
        r, g, b = (int(text[i:i + 2], 16) for i in (0, 2, 4))
    except ValueError:
        return None
    return (r >> 3) << 11 | (g >> 2) << 5 | b >> 3


class City:
    def __init__(self, name):
        self.name, self.place, self.plane = name, PLACES[name], Plane(name)
        self.land = np.load(os.path.join(CACHE, f'{name}-land.npy'))
        self.base = self.place['water']

    def ground(self, x, z):
        return buildings.sampled(self.land, ground.CELLS[0], x, z)

    def query(self, theme, kind, half, columns):
        table = overture.query(theme, kind, self.plane.box(half), columns, f'{self.name}-{half}')
        return table, buildings.flatten(table, self.plane)

    # ---- 建物 --------------------------------------------------------------
    def buildings(self):
        table, shapes = self.query('buildings', 'building', WIDE, ['id', *BUILDING, 'has_parts'])
        part_table, part_shapes = self.query('buildings', 'building_part', WIDE, ['building_id', *[c for c in BUILDING if c not in ('subtype', 'class')]])
        center = shapely.centroid(shapes)
        x, z = shapely.get_x(center), shapely.get_y(center)
        area = shapely.area(shapes)
        under = np.array([bool(u) for u in table.column('is_underground').to_pylist()]) | (np.nan_to_num(buildings.numbers(table, 'level')) < 0)
        keep = (np.maximum(np.abs(x), np.abs(z)) < WIDE) & (area > LEAST) & ~under
        # 作り込んだ見どころは、別に描く
        for lat, lon, reach in self.place.get('omit', []):
            px, pz = self.plane.flat(lon, lat)
            keep &= np.hypot(x - px, z - pz) > reach
        table, shapes, x, z, area = table.filter(keep), shapes[keep], x[keep], z[keep], area[keep]

        height, floors = buildings.numbers(table, 'height'), buildings.numbers(table, 'num_floors')
        known = np.where(np.isnan(height), floors * 3.2 + 1, height)
        known[(known < 2) | (known > 830)] = np.nan
        kinds = words(table, 'class')
        code = np.array([buildings.KINDS.index(k) if k in buildings.KINDS else 0 for k in kinds])
        px, pz = ground.points(ground.CELLS[0])
        bulk = np.maximum(ground.surface(self.plane, px, pz) - self.land, 0)
        height = buildings.guess(shapes, code, bulk, self.lines, known, self.name)
        print(f'建物 {len(shapes)} 棟。高さが分かっていたもの {np.mean(~np.isnan(known)) * 100:.0f}%')

        # 部分ごとの高さがある建物は、外形の代わりに部分を使う
        ids = table.column('id').to_pylist()
        row = {ids[i]: i for i, has in enumerate(table.column('has_parts').to_pylist()) if has}
        owner = np.array([row.get(b, -1) for b in part_table.column('building_id').to_pylist()])
        part_under = np.array([bool(u) for u in part_table.column('is_underground').to_pylist()])
        use = (owner >= 0) & ~part_under & (shapely.area(part_shapes) > 1)
        part_table, part_shapes, owner = part_table.filter(use), part_shapes[use], owner[use]
        part_height = buildings.numbers(part_table, 'height')
        part_floors = buildings.numbers(part_table, 'num_floors') * 3.4
        part_low = np.nan_to_num(np.where(np.isnan(buildings.numbers(part_table, 'min_height')), buildings.numbers(part_table, 'min_floor') * 3.4, buildings.numbers(part_table, 'min_height')))
        part_height = np.where(np.isnan(part_height), part_floors, part_height)
        part_height = np.where(np.isnan(part_height), np.maximum(height[owner], part_low + 3), part_height)
        standing = np.zeros(len(shapes))
        np.add.at(standing, owner[part_low < 4], shapely.area(part_shapes[part_low < 4]))
        lowest = np.full(len(shapes), np.inf)
        np.minimum.at(lowest, owner, np.where(part_low >= 4, part_low, part_height))
        whole = np.ones(len(shapes), bool)
        whole[np.unique(owner)] = False
        thin = ~whole & (standing < 0.55 * area)  # 部分だけでは足もとが足りない
        height = np.where(thin, np.minimum(height, lowest), height)
        whole |= thin & (height > 2.5)

        low = np.nan_to_num(np.where(np.isnan(buildings.numbers(table, 'min_height')), buildings.numbers(table, 'min_floor') * 3.4, buildings.numbers(table, 'min_height')))
        text = [words(table, c) for c in ('subtype', 'class', 'facade_color', 'facade_material', 'roof_shape')]
        part_text = [words(part_table, c) for c in ('facade_color', 'facade_material', 'roof_shape')]
        rows = {
            'shape': np.concatenate([shapes[whole], part_shapes]),
            'height': np.concatenate([height[whole], part_height]),
            'low': np.concatenate([low[whole], part_low]),
            'top': np.concatenate([height[whole], height[owner]]),  # 見た目の種類は、建物全体の高さで決める
            'area': np.concatenate([area[whole], area[owner]]),
            'use': np.concatenate([text[1][whole], text[1][owner]]),
            'group': np.concatenate([text[0][whole], text[0][owner]]),
            'colour': np.concatenate([text[2][whole], part_text[0]]),
            'material': np.concatenate([text[3][whole], part_text[1]]),
            'roof': np.concatenate([text[4][whole], part_text[2]]),
            'rise': np.concatenate([buildings.numbers(table, 'roof_height')[whole], buildings.numbers(part_table, 'roof_height')]),
            'turn': np.concatenate([buildings.numbers(table, 'roof_direction')[whole], buildings.numbers(part_table, 'roof_direction')]),
            'x': np.concatenate([x[whole], x[owner]]),
            'z': np.concatenate([z[whole], z[owner]]),
            'part': np.concatenate([np.zeros(whole.sum(), bool), np.ones(len(owner), bool)]),
        }
        # 部分のどれかが高ければ、その建物はまるごと遠くからも見えるようにする
        crest = height.copy()
        np.maximum.at(crest, owner, part_height)
        rows['crest'] = np.concatenate([crest[whole], crest[owner]])
        return rows

    def looks(self, rows):
        """建物ごとの、見た目の種類"""
        rng = np.random.default_rng(7)
        luck = rng.random(len(rows['x']))
        # 1つの建物の部分どうしは、同じ見た目にする
        same = interleave((rows['x'] + 20000).astype(int), (rows['z'] + 20000).astype(int))
        _, first, back = np.unique(same, return_index=True, return_inverse=True)
        luck = np.where(rows['part'], luck[first][back], luck)
        h, a, use, group = rows['top'], rows['area'], rows['use'], rows['group']
        home = np.isin(use, list(RESIDENTIAL)) | (group == 'residential')
        work = np.isin(use, list(WORK)) | (group == 'commercial') | (group == 'civic')
        kind = np.full(len(h), SHOP)
        if self.name == 'tokyo':
            kind = np.select(
                [(h < 11.5) & (a < 220), h < 18, h < 60, h < 90],
                [HOUSE,
                 np.where(home & (a > 110) | (luck < 0.35), FLATS, SHOP),
                 np.where(home | ~work & (luck < np.where(a > 700, 0.3, 0.6)), FLATS, np.where(luck < 0.8, OFFICE, SHOP)),
                 np.where(home | ~work & (luck < 0.45), FLATS, np.where(luck < 0.75, OFFICE, GLASS))],
                np.where(home, FLATS, np.where(luck < 0.35, OFFICE, GLASS)))
        elif self.name == 'newyork':
            island = self.inside('manhattan', rows['x'], rows['z'])
            kind = np.select(
                [(h < 12) & ~island, h < 40, h < 100],
                [np.where(a < 260, HOUSE, np.where(luck < 0.5, MASONRY, SHED)),
                 np.where(luck < 0.88, MASONRY, SHOP),
                 np.where(luck < 0.68, MASONRY, np.where(luck < 0.85, OFFICE, GLASS))],
                np.where(luck < 0.42, MASONRY, np.where(luck < 0.55, OFFICE, GLASS)))
        else:
            old = np.hypot(rows['x'] - 1800, (rows['z'] - 600) * 1.15) < 5000
            kind = np.select(
                [(h < 11) & (a < 260), (h < 34) & old, h < 60],
                [HOUSE, np.where((h > 11) & (luck < 0.86), STONE, SHOP), np.where(home | (luck < 0.6), FLATS, OFFICE)],
                np.where(home, FLATS, np.where(luck < 0.25, OFFICE, GLASS)))
        kind = np.where(np.isin(use, list(SHEDS)) | (group == 'industrial') | (a > 3000) & (h < 13) & ~home, SHED, kind)
        kind = np.where(np.isin(use, list(SACRED)) | (group == 'religious'), MONUMENT, kind)
        kind = np.where(rows['material'] == 'glass', GLASS, kind)
        kind = np.where(np.isin(rows['material'], ['brick', 'sandstone', 'limestone']) & (kind != MONUMENT) & (self.name == 'newyork'), MASONRY, kind)
        for lat, lon, reach in self.place.get('monuments', []):
            x, z = self.plane.flat(lon, lat)
            kind = np.where(np.hypot(rows['x'] - x, rows['z'] - z) < reach, MONUMENT, kind)
        # 壁のない屋根
        thin = (use == 'roof') & ~rows['part']
        rows['low'] = np.where(thin & (rows['low'] < 1), np.maximum(rows['height'] - 0.8, 2.5), rows['low'])
        return np.where((use == 'roof') & (rows['height'] - rows['low'] < 1.6), CANOPY, kind)

    def inside(self, name, x, z):
        outline = self.place['regions'][name]
        lon, lat = np.array(outline).T[::-1]
        px, pz = self.plane.flat(lon, lat)
        return shapely.contains_xy(shapely.Polygon(np.stack([px, pz], 1)), x, z)

    def pack_buildings(self, rows, kinds, tint, chosen, origin):
        """chosen の建物を、origin からの位置で書く"""
        out = Bytes(11)
        last, floor = (0, 0), 0
        for i in chosen:
            shape = rows['shape'][i]
            for polygon in getattr(shape, 'geoms', [shape]):
                rings = [np.asarray(polygon.exterior.coords)[:-1, :2]]
                rings += [np.asarray(r.coords)[:-1, :2] for r in polygon.interiors if shapely.Polygon(r).area > 12]
                snapped = []
                for k, ring in enumerate(rings):
                    q = np.round((ring - origin) / STEP).astype(int)
                    q = q[np.any(q != np.roll(q, 1, 0), 1)]
                    if len(q) < 3:
                        continue
                    turn = np.sum(q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1])
                    snapped.append(q[::-1] if (turn < 0) == (k == 0) else q)  # 外は左回り、穴は右回りにそろえる
                if not snapped or len(snapped[0]) > 1000:
                    continue
                ring = polygon.exterior.coords
                stand = self.ground(np.array([c[0] for c in ring]), np.array([c[1] for c in ring])).min()
                low, high = max(0, rows['low'][i]), rows['height'][i]
                if high - low < 0.4:
                    high = low + 0.4
                colour = colour565(rows['colour'][i]) if rows['colour'][i] else None
                shape_code = ROOFS.get(rows['roof'][i], 0)
                flags = kinds[i] | (16 if low > 0 else 0) | (32 if colour is not None else 0) | (64 if len(snapped) > 1 else 0) | (128 if shape_code or rows['roof'][i] == 'flat' else 0)
                out.byte(0, flags)
                out.whole(1, len(snapped[0]))
                if len(snapped) > 1:
                    out.whole(2, len(snapped) - 1)
                    for ring in snapped[1:]:
                        out.whole(2, len(ring))
                last = out.path(3, [snapped[0][0]], last)
                at = out.path(4, snapped[0][1:], last)
                for ring in snapped[1:]:
                    at = out.path(4, ring, at)
                out.whole(5, round(high * 4))
                level = round(stand * 4)
                out.signed(6, level - floor)
                floor = level
                if low > 0:
                    out.whole(7, round(low * 4))
                if colour is not None:
                    out.lanes[8] += int(colour).to_bytes(2, 'little')
                if flags & 128:
                    rise = rows['rise'][i]
                    if np.isnan(rise):
                        rise = min(0.4 * np.sqrt(polygon.area), (high - low) * 0.5, 9) if shape_code else 0
                    turn = rows['turn'][i]
                    out.byte(9, shape_code | (16 if not np.isnan(turn) else 0))
                    out.whole(9, round(min(rise, high - low) * 4))
                    out.byte(9, 0 if np.isnan(turn) else int(turn / 360 * 256) % 256)
                out.byte(10, tint[i])
        return out.done(), len(out.lanes[0])

    def roof_colours(self, rows):
        """屋根の色は、衛星写真から取る。似た色をまとめて、64色の番号で持つ"""
        half, size = ground.PICTURES[0]
        bands, _ = sentinel.picture(self.plane, half, size)
        wide, _ = sentinel.picture(self.plane, 40960, 2048)
        built = np.ones((size, size), np.float32)
        near, far = ground.tone(bands, built, half, size), ground.tone(wide, np.ones((2048, 2048), np.float32), 40960, 2048)
        centre = shapely.point_on_surface(rows['shape'])
        x, z = shapely.get_x(centre), shapely.get_y(centre)
        inside = np.maximum(np.abs(x), np.abs(z)) < half - 20
        pick = lambda image, cell: np.stack([buildings.sampled(band, cell, x - cell / 2, z - cell / 2) for band in image], 1)
        colours = np.where(inside[:, None], pick(near, 10), pick(far, 40))
        palette, index = kmeans2(colours.astype(np.float64)[:: max(1, len(colours) // 60000)], 64, seed=3, minit='++')
        palette = palette[np.argsort(palette.sum(1))]
        index = np.argmin(((colours[:, None, :] - palette[None]) ** 2).sum(2), 1) if len(colours) < 50000 else np.concatenate(
            [np.argmin(((part[:, None, :] - palette[None]) ** 2).sum(2), 1) for part in np.array_split(colours, len(colours) // 50000)])
        return index, [[int(round(c * 255)) for c in p] for p in palette]

    # ---- 全体 --------------------------------------------------------------
    def build(self):
        self.lines, self.network = roads.load(self)
        rows = self.buildings()
        kinds = self.looks(rows)
        tint, palette = self.roof_colours(rows)
        rows['shape'] = shapely.simplify(rows['shape'], 0.35)
        order = interleave(((rows['x'] + 16000) / 8).astype(int), ((rows['z'] + 16000) / 8).astype(int))
        tall = rows['crest'] >= TALL
        out = os.path.join(OUT, self.name)
        where, chunks, at = {}, [], 0
        surface = roads.Surface(self)
        count = 0
        cx, cz = np.floor(rows['x'] / 1000).astype(int), np.floor(rows['z'] / 1000).astype(int)
        for tz in range(-HALF, HALF):
            for tx in range(-HALF, HALF):
                chosen = np.where((cx == tx) & (cz == tz) & ~tall)[0]
                body, n = self.pack_buildings(rows, kinds, tint, chosen[np.argsort(order[chosen])], np.array([tx, tz]) * 1000)
                count += n
                sections = [body, *surface.pack(tx, tz)]
                head = np.array([len(s) for s in sections], '<u4').tobytes()
                data = ground.deflate(head + b''.join(sections))
                where[f'{tx},{tz}'] = [at, len(data)]
                chunks.append(data)
                at += len(data)
        with open(os.path.join(out, 'tiles.bin'), 'wb') as f:
            f.write(b''.join(chunks))
        # 高い建物は、2km 四方ごとに分ける
        bx, bz = np.floor(rows['x'] / 2000).astype(int), np.floor(rows['z'] / 2000).astype(int)
        sections, corners = [], []
        for z in range(-7, 7):
            for x in range(-7, 7):
                chosen = np.where((bx == x) & (bz == z) & tall)[0]
                if len(chosen):
                    chosen = chosen[np.argsort(-rows['crest'][chosen], kind='stable')]
                    sections.append(self.pack_buildings(rows, kinds, tint, chosen, np.array([x, z]) * 2000)[0])
                    corners.append([x, z])
        ribbons = surface.elevated()
        head = np.array([len(s) for s in [*sections, ribbons]], '<u4').tobytes()
        data = ground.deflate(head + b''.join(sections) + ribbons)
        with open(os.path.join(out, 'tall.bin'), 'wb') as f:
            f.write(data)
        with open(os.path.join(out, 'city.json'), 'w') as f:
            json.dump({'half': HALF, 'tiles': [where[f'{x},{z}'] for z in range(-HALF, HALF) for x in range(-HALF, HALF)], 'tall': corners, 'roofs': palette}, f, separators=(',', ':'))
        print(f'{self.name}: 1km四方の {len(chunks)} 枚で {at / 1e6:.2f} MB(建物 {count} 棟、最大の1枚 {max(map(len, chunks)) / 1024:.0f} KB)、高い建物 {tall.sum()} で {len(data) / 1e6:.2f} MB')


if __name__ == '__main__':
    City(sys.argv[1]).build()
