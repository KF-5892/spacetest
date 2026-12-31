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
import pyarrow as pa
import shapely
from scipy.cluster.vq import kmeans2
from scipy.spatial import cKDTree
from shapely import affinity

import buildings
import france
import ground
import overture
import plateau
import roads
import sentinel
import survey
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
HOUSE, SHOP, FLATS, OFFICE, GLASS, MASONRY, STONE, SHED, MONUMENT, CANOPY, PALACE = range(11)
UNKNOWN = 15        # 屋根の形が分からない印
ROOFS = {'flat': 0, 'hipped': 1, 'half_hipped': 1, 'gabled': 2, 'saltbox': 2, 'gambrel': 2, 'mansard': 3, 'dome': 4, 'onion': 5, 'skillion': 6, 'round': 7, 'pyramidal': 8, 'sawtooth': 0}
RESIDENTIAL = {'house', 'detached', 'semidetached_house', 'terrace', 'apartments', 'residential', 'dormitory', 'bungalow'}
WORK = {'commercial', 'office', 'retail', 'public', 'civic', 'hotel', 'hospital', 'government', 'university', 'supermarket'}
SACRED = {'church', 'cathedral', 'chapel', 'temple', 'shrine', 'monastery', 'mosque', 'synagogue', 'religious'}
CIVIC = {'public', 'civic', 'government', 'school', 'university', 'college', 'library', 'hospital'}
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
        table, shapes = self.query('buildings', 'building', WIDE, ['id', *BUILDING, 'has_parts', 'sources'])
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
        self.walls = shapes
        table, shapes, x, z, area = table.filter(keep), shapes[keep], x[keep], z[keep], area[keep]

        height, floors = buildings.numbers(table, 'height'), buildings.numbers(table, 'num_floors')
        kinds = words(table, 'class')
        machine = buildings.machine(table)
        seen, height = np.where(machine, height, np.nan), np.where(machine, np.nan, height)  # 機械による推定と、測ったり調べたりした高さ
        for lat, lon, tall, *_ in self.place.get('heights', []):
            px, pz = self.plane.flat(lon, lat)
            height[shapely.contains_xy(shapes, float(px), float(pz))] = tall
        known = np.where(np.isnan(height), self.storeys(table, floors, area), height)
        known[(known < 2) | (known > 830)] = np.nan
        measured, split, most = None, {}, np.inf
        official, bare = height, np.zeros(len(shapes), bool)  # bare は、軒までの高さで、屋根の分を含まないもの
        summit = height  # 地図に書かれた、屋根や塔まで含めた高さ
        if self.place.get('eaves'):
            pointed = np.isin(words(table, 'roof_shape'), ['pyramidal', 'dome', 'onion', 'cone', 'spherical'])
            known, bare, most, split = self.eaves(shapes, x, z, height, floors, known, kinds, pointed)
            official = known
        # ほかに手がかりがなければ、機械による推定を、測量に合わせて直して使う
        rough = np.isnan(known) & (seen > 1.5)
        known, bare = np.where(rough, np.minimum(np.interp(seen, buildings.SEEN, buildings.REAL), most), known), bare | rough
        if self.place.get('surveyed_buildings'):
            keep, measured = self.surveyed(table, shapes, x, z, area, height, floors, known, kinds, part_table)
            table, shapes, x, z, area, official, summit, floors, known, kinds, bare, rough = table.filter(keep), shapes[keep], x[keep], z[keep], area[keep], height[keep], height[keep], floors[keep], known[keep], kinds[keep], bare[keep], rough[keep]
        solid, uses, heights, rough = [np.concatenate([a, b]) if measured else a for a, b in (
            (shapes, measured and measured.shape), (kinds, measured and measured.use), (known, measured and measured.peak), (rough, measured and np.zeros(len(measured.peak), bool)))]
        code = np.array([buildings.KINDS.index(k) if k in buildings.KINDS else 0 for k in uses])
        px, pz = ground.points(ground.CELLS[0])
        bulk = np.maximum(ground.surface(self.plane, px, pz) - self.land, 0)
        print(f'建物 {len(solid)} 棟。高さが分かっていたもの {np.mean(~np.isnan(heights) & ~rough) * 100:.1f}%、機械による推定を直したもの {np.mean(rough) * 100:.1f}%')
        heights = buildings.guess(solid, code, bulk, self.lines, heights, rough, self.name)
        if measured:
            self.walls = solid
        # 建物全体は高いのに、部分がどこまで低ければ、描きかけとみなすか。駅や教会は、となりのビルの高さが書かれていることがある
        odd = np.isin(words(table, 'subtype'), ['religious', 'transportation'])
        partial = np.where((floors >= 15) & (official / floors > 2.5) & (official / floors < 6.5), 0.6, np.where((official >= 60) & (area < 3000) & ~odd, 0.4, 0))
        height = np.where(np.isnan(known), np.minimum(heights[:len(shapes)], np.minimum(most, self.ceiling(shapes, x, z, kinds, measured))), known)

        # 部分ごとの高さがある建物は、外形の代わりに部分を使う
        ids = table.column('id').to_pylist()
        row = {ids[i]: i for i, has in enumerate(table.column('has_parts').to_pylist()) if has}
        owner = np.array([row.get(b, -1) for b in part_table.column('building_id').to_pylist()])
        part_under = np.array([bool(u) for u in part_table.column('is_underground').to_pylist()])
        use = (owner >= 0) & ~part_under & (shapely.area(part_shapes) > 1)
        part_table, part_shapes, owner = part_table.filter(use), part_shapes[use], owner[use]
        part_height, levels = buildings.numbers(part_table, 'height'), buildings.numbers(part_table, 'num_floors')
        # 部分の階数しかなければ、建物全体の1階あたりの高さを使う。軒の高さは、いちばん広い部分のものとみる
        pairs, back = np.unique(np.stack([owner, np.nan_to_num(levels)]), axis=1, return_inverse=True)
        order = np.argsort(np.bincount(back.ravel(), weights=shapely.area(part_shapes)))
        widest = np.zeros(len(shapes))
        widest[pairs[0, order].astype(int)] = pairs[1, order]
        storey = height[owner] / np.where(bare & (widest > 0), widest, floors)[owner]
        part_floors = levels * np.where((storey > 2.8) & (storey < 6.5), storey, 3.4)
        part_low = np.nan_to_num(np.where(np.isnan(buildings.numbers(part_table, 'min_height')), buildings.numbers(part_table, 'min_floor') * 3.4, buildings.numbers(part_table, 'min_height')))
        part_height = np.where(np.isnan(part_height), part_floors, part_height)
        told = ~np.isnan(part_height) | (part_low > 0)
        # 高さの書かれていない部分のうち、とがった屋根の塔や棟は、建物のいちばん高い所まであるとみる
        roofed = ~np.isin(words(part_table, 'roof_shape'), ['', 'flat'])
        rest = np.where(roofed & bare[owner], np.fmax(height, summit)[owner], height[owner])
        part_height = np.where(np.isnan(part_height), np.maximum(rest, part_low + 3), part_height)
        # 低い所の部分しか描かれていない塔は、部分を使わず、外形のまま描く
        reach = np.zeros(len(shapes))
        np.maximum.at(reach, owner, part_height)
        use = ~(reach < partial * np.nan_to_num(height))[owner]
        # 屋根の形だけを描いた部分のように、高さの書かれていない部分がほとんどの建物も、外形のまま描く
        size, foot = shapely.area(part_shapes), part_low < 4
        plain = np.bincount(owner, weights=size * told, minlength=len(shapes)) < 0.5 * np.bincount(owner, weights=size, minlength=len(shapes))
        tower = np.zeros(len(shapes))
        np.maximum.at(tower, owner[told], part_height[told])
        plain &= ~(tower > 1.02 * np.nan_to_num(height))  # 塔の高さだけが書かれているなら、部分を使う
        use &= ~plain[owner]
        # 建物の外形が、いちばん高い部分として重ねて描かれていることがある。ほかの部分で足もとが埋まるなら、塔の形を隠すので使わない
        full = foot & (shapely.area(shapely.intersection(part_shapes, shapes[owner])) > 0.93 * area[owner]) & (size < 1.07 * area[owner])
        others = np.bincount(owner[foot & ~full], weights=size[foot & ~full], minlength=len(shapes))
        double = full & (part_height > 0.95 * reach[owner]) & (others > 0.55 * area)[owner]
        use &= ~double
        # 低い付属棟だけが部分として描かれている建物も、外形のまま描く
        ground_floor = np.bincount(owner[foot & use], weights=size[foot & use], minlength=len(shapes))
        annex = (ground_floor > 0) & (ground_floor < 0.55 * area) & (reach < 0.8 * np.nan_to_num(known))
        use &= ~annex[owner]
        print(f'  部分に高さが書かれていない建物 {plain.sum()} 棟、低い付属棟だけの建物 {annex.sum()} 棟、外形が重ねて描かれていた建物 {len(np.unique(owner[double]))} 棟')
        part_table, part_shapes, owner, part_height, part_low = part_table.filter(use), part_shapes[use], owner[use], part_height[use], part_low[use]
        # 測量で高さの違う部分に分かれている建物も、同じように扱う。地図に部分が描かれていれば、そちらを使う
        drawn = set(owner)
        more = [(k, *piece) for k, pieces in split.items() if k not in drawn for piece in pieces]
        part_bare = np.arange(len(owner) + len(more)) >= len(owner)
        if more:
            blank = pa.table({name: pa.nulls(len(more), part_table.schema.field(name).type) for name in part_table.column_names})
            part_table, part_low = pa.concat_tables([part_table, blank]), np.concatenate([part_low, np.zeros(len(more))])
            owner, part_shapes, part_height = [np.concatenate([old, new]) for old, new in zip((owner, part_shapes, part_height), map(list, zip(*more)))]
        whole = np.ones(len(shapes), bool)
        whole[np.unique(owner)] = False
        # 部分だけでは足もとが足りない建物は、外形を、いちばん低い部分の高さまで描く
        size, foot = shapely.area(part_shapes), part_low < 4
        standing = np.bincount(owner[foot], weights=size[foot], minlength=len(shapes))
        lowest, raised, widest = np.full(len(shapes), np.inf), np.full(len(shapes), np.inf), np.zeros(len(shapes))
        np.minimum.at(lowest, owner, np.where(foot, part_height, part_low))
        np.minimum.at(raised, owner[~foot], part_low[~foot])
        thin = ~whole & (standing < 0.55 * area)
        # 塔だけが部分として描かれているなら、残りは低層部とみる
        main = foot & (part_height > 0.9 * reach[owner])
        np.maximum.at(widest, owner[main], size[main])
        site = thin & np.isinf(raised) & (standing > 0.15 * area) & ((area > 4500) | (self.name != 'tokyo') & (widest > 500))
        height = np.where(thin, np.minimum(height, np.where(site, np.minimum(lowest, np.clip(0.15 * reach, 8, 25)), lowest)), height)
        whole |= thin & (height > 2.5)

        low = np.nan_to_num(np.where(np.isnan(buildings.numbers(table, 'min_height')), buildings.numbers(table, 'min_floor') * 3.4, buildings.numbers(table, 'min_height')))
        text = [words(table, c) for c in ('subtype', 'class', 'facade_color', 'facade_material', 'roof_shape')]
        part_text = [words(part_table, c) for c in ('facade_color', 'facade_material', 'roof_shape')]
        # 色も材料も書かれていない部分は、建物全体のもの、それもなければ、いちばん大きい部分のものを引き継ぐ
        size = shapely.area(part_shapes) * np.maximum(part_height - part_low, 0.1)
        told = (part_text[0] != '') | (part_text[1] != '')
        main = np.flatnonzero(told & (size > 0.3 * np.bincount(owner, weights=size, minlength=len(shapes))[owner]))
        main = main[(text[2][owner[main]] == '') & (text[3][owner[main]] == '')]
        main = main[np.argsort(size[main])]
        for k, mine in enumerate(part_text[:2]):
            shared = text[2 + k].copy()
            shared[owner[main]] = mine[main]
            part_text[k] = np.where(told, mine, shared[owner])
        # 部分のどれかが高ければ、その建物はまるごと遠くからも見えるようにする
        crest = height.copy()
        np.maximum.at(crest, owner, part_height)
        rows = {
            'shape': np.concatenate([shapes[whole], part_shapes]),
            'height': np.concatenate([height[whole], part_height]),
            'low': np.concatenate([low[whole], part_low]),
            'top': np.concatenate([height[whole], crest[owner]]),  # 見た目の種類は、いちばん高い所で決める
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
            'crest': np.concatenate([crest[whole], crest[owner]]),
            'bare': np.concatenate([(bare & ~thin)[whole], part_bare]),
        }
        rows['sure'] = np.zeros(len(rows['shape']), bool)
        self.towers(rows)
        if measured:
            more = self.measured_rows(measured, heights[len(shapes):])
            rows = {name: np.concatenate([rows[name], more[name]]) for name in rows}
        for lat, lon, tall, footing in self.place.get('pagodas', []):
            rows = self.pagoda(rows, shapely.Point(*map(float, self.plane.flat(lon, lat))), tall, footing)
        return rows

    def pagoda(self, rows, spot, tall, footing):
        """五重塔。地図の外形を、胴と軒を5回重ね、相輪を立てたものに置き換える。上の段ほど小さい"""
        old = np.flatnonzero(shapely.contains(rows['shape'], spot))
        size = shapely.area(rows['shape'][old])
        shape = rows['shape'][old[np.argmin(size)]]
        old = old[size < 1.5 * shape.area]  # 広い土台の建物があれば、残す
        wide = shape.area ** 0.5
        plan = affinity.translate(shape.minimum_rotated_rectangle, -shape.centroid.x, -shape.centroid.y)
        plan = affinity.scale(plan, 1 / plan.area ** 0.5, 1 / plan.area ** 0.5, origin=(0, 0))
        square = lambda size: affinity.translate(affinity.scale(plan, size, size, origin=(0, 0)), shape.centroid.x, shape.centroid.y)
        # 軒の高さ。先端までの約3割は相輪で、いちばん下の段は少し高い。寸法の割合は、代表的な五重塔による推定
        first, last = footing + 0.15 * (tall - footing), footing + 0.72 * (tall - footing) - 0.17 * wide - 0.5
        pieces, low = [], 0
        for i in range(5):
            eaves = wide * (1 - 0.06 * i)
            under, rise = first + (last - first) * i / 4, 0.22 * eaves
            pieces += [(0.5 * eaves, low, under + 0.4, 'flat', 0), (eaves, under, under + 0.5 + rise, 'hipped', rise)]
            low = under + 0.5
        pieces.append((max(0.075 * wide, 1.2), pieces[-1][2] - 0.6, tall, 'flat', 0))
        k = np.full(len(pieces), old[0])
        more = {name: rows[name][k] for name in rows}
        more['shape'] = np.array([square(p[0]) for p in pieces])
        for name, column in (('low', 1), ('height', 2), ('roof', 3), ('rise', 4)):
            more[name] = np.array([p[column] for p in pieces], dtype=rows[name].dtype)
        for name, value in (('use', 'temple'), ('group', ''), ('colour', '#9c4a36'), ('material', ''), ('part', True), ('sure', True), ('turn', np.nan), ('top', tall), ('crest', tall), ('area', shape.area), ('x', spot.x), ('z', spot.y)):
            more[name] = np.full(len(pieces), value, dtype=rows[name].dtype)
        stay = np.setdiff1d(np.arange(len(rows['shape'])), old)
        return {name: np.concatenate([rows[name][stay], more[name]]) for name in rows}

    def storeys(self, table, floors, area):
        """階数から求めた高さ。1階あたりの高さは、地図に高さと階数の両方がある建物の中央値による"""
        use, group = words(table, 'class'), words(table, 'subtype')
        home = np.isin(use, list(RESIDENTIAL)) | (group == 'residential')
        work = (np.isin(use, list(WORK - {'hotel'})) | np.isin(group, ['commercial', 'civic']) & (use != 'hotel')) & ~home
        if self.name == 'paris':  # 測量に合わせた、軒の高さ
            return np.where(work & (floors >= 13), floors * 3.5, np.maximum(floors * 2.6 + 3, floors * 2.85))
        office = np.where(floors < 13, 4.0, 4.6 if self.name == 'tokyo' else 4.0)
        return np.where(work, floors * office, np.where(home | (area < 1200), floors * 3.2 + 1, floors * 3.7))

    def historic(self, x, z):
        """パリの、古い石造りの街並みが続く範囲"""
        return np.hypot(x - 1800, (z - 600) * 1.15) < 5000

    def eaves(self, shapes, x, z, height, floors, known, kinds, pointed):
        """建物の高さを、測量による軒の高さに置き換える。戻り値は [高さ, 軒までの高さか, 推定するときの上限, 高さの違う部分]"""
        found, most, split = france.match(shapes, self.plane, WIDE)
        told = np.where(np.isnan(height), known, np.nan)  # 階数から求めた高さ
        church = np.isin(kinds, list(SACRED))             # 地図の高さは、塔の先までのことが多い
        # 測量よりずっと高く書かれている建物は、測量のあとに建て替わったとみる。古い街並みの中では、屋根や塔まで含めた高さのことが多い
        later = (height >= 20) & (height > 1.35 * found) & ~self.historic(x, z)
        tagged = ~np.isnan(height) & ~(church & ~np.isnan(found)) & (np.isnan(found) | (height >= 45) | later | pointed)
        taller = (told > 1.5 * found) & (told > found + 6)
        wrong = (found > 40) & (floors >= 2) & (floors * 4.5 + 5 < 0.7 * found)
        mine = ~np.isnan(found) & ~tagged & ~taller & ~wrong
        print(f'  高さは 測量 {mine.sum()} 棟、地図 {tagged.sum()} 棟、階数 {(~mine & ~tagged & ~np.isnan(told)).sum()} 棟')
        pieces = {}
        for k, parts in split.items():
            top = max(high for _, high in parts)
            if mine[k]:
                pieces[k] = parts
            elif tagged[k] and top > 0.6 * height[k]:  # 塔の部分だけを、地図に書かれた高さにする
                pieces[k] = [(shape, height[k] if high == top else high) for shape, high in parts]
        return np.where(mine, found, np.where(tagged, height, told)), ~tagged, most, pieces

    def ceiling(self, shapes, x, z, kinds, measured):
        """高さを推定するときの上限。推定では、まわりの高いビルに引かれて高くなりすぎる建物がある"""
        most = np.where(kinds == 'roof', 12.0, np.inf)
        for lat, lon, reach, limit in self.place.get('low', []):
            px, pz = self.plane.flat(lon, lat)
            most = np.where(np.hypot(x - px, z - pz) < reach, np.minimum(most, limit), most)
        if measured:
            # 測量のある所で、測量に載っていない細長い建物は、ほとんどが高架の下の店や駅の上屋
            short, long = buildings.sides(shapes)
            covered = cKDTree(np.stack([measured.x, measured.z], 1)).query(np.stack([x, z], 1), distance_upper_bound=80)[0] < 80
            thin = covered & (long > 90) & (long > 4 * short) & np.isin(kinds, ['', 'commercial', 'retail'])
            most = np.where(thin, np.minimum(most, 11), most)
        return most

    def towers(self, rows):
        """低層部と塔に分けて描く建物。塔の外形は地図にないので、敷地の真ん中に置く"""
        for lat, lon, _, podium, share in (h for h in self.place.get('heights', []) if len(h) > 3):
            px, pz = self.plane.flat(lon, lat)
            k = np.flatnonzero(shapely.contains_xy(rows['shape'], float(px), float(pz)))[0]
            tower = survey.middle(rows['shape'][k], share)
            for name in rows:
                rows[name] = np.append(rows[name], rows[name][k:k + 1])
            rows['shape'][-1], rows['low'][-1], rows['height'][k] = tower, podium - 0.5, podium
            rows['roof'][[k, -1]], rows['rise'][[k, -1]], rows['part'][[k, -1]] = 'flat', 1.0, True

    def surveyed(self, table, shapes, x, z, area, height, floors, known, kinds, part_table):
        """測量の建物を読み、地図から残す建物を選ぶ。height は地図に書かれた高さ、known はそれを階数で補ったもの"""
        found = survey.Survey(plateau.buildings(self.plane, WIDE), *plateau.faces(self.plane, WIDE))
        keep = np.maximum(np.abs(found.x), np.abs(found.z)) < WIDE
        # 作り込んだ見どころと、そのまわりの広い建物は、地図のほうを使う
        spared = np.zeros(len(found.shape), bool)
        for lat, lon, reach in self.place.get('omit', []):
            px, pz = self.plane.flat(lon, lat)
            spot = shapely.Point(float(px), float(pz))
            keep &= np.hypot(found.x - px, found.z - pz) > reach
            spared |= shapely.intersects(found.shape, spot)
        found.keep(keep & ~spared)
        # 部分ごとの高さがある建物の、いちばん高い所
        row = {b: i for i, (b, has) in enumerate(zip(table.column('id').to_pylist(), table.column('has_parts').to_pylist())) if has}
        owner = np.array([row.get(b, -1) for b in part_table.column('building_id').to_pylist()])
        tops = np.nan_to_num(buildings.numbers(part_table, 'height'))
        crest = np.zeros(len(shapes))
        np.maximum.at(crest, owner[owner >= 0], tops[owner >= 0])
        plots, grounds = self.query('base', 'land_use', 7400, AREA)
        sites = grounds[np.isin(words(plots, 'class'), ['construction', 'brownfield', 'greenfield']) & np.isin(shapely.get_type_id(grounds), [3, 6])]
        named = np.isin(words(table, 'roof_shape'), survey.NAMED)
        least = np.where(np.isnan(height), floors * 3.2 + 1, height)  # 階数からは、少なめに見積もる
        stay, clear, (i, j, shared) = survey.newer(shapes, area, least, crest, named, sites, found)
        # 重なりの大きい地図の建物から、寺社や駅などの種類、色、屋根の形を引き継ぐ
        best = np.full(len(found.shape), -1)
        order = np.argsort(shared, kind='stable')
        best[j[order]] = i[order]
        gap = np.zeros(len(found.shape))
        gap[j[order]] = shared[order]
        same = gap > 0.5 * found.area
        carry = lambda values, empty: np.where(same, values[best], empty)
        holy = np.isin(kinds, survey.HALLS)
        old = carry(np.where((words(table, 'subtype') == 'religious') & (kinds == ''), 'religious', kinds), '')
        found.crown, crowned, found.others = survey.crowns(shapes, area, known, height, holy, found, (i, j, shared))
        old = np.where([c is not None and p < 45 for c, p in zip(found.crown, found.peak)], 'temple', old)
        special = np.isin(old, list(SACRED | {'train_station', 'greenhouse', 'grandstand'})) | (found.use == '') & (old != 'roof')
        found.use = np.where(special & (old != ''), old, found.use).astype(object)
        for name in ('facade_color', 'facade_material', 'roof_shape'):
            setattr(found, name, carry(words(table, name), '').astype(object))
        for name in ('roof_height', 'roof_direction'):
            setattr(found, name, carry(buildings.numbers(table, name), np.nan))
        # 大きな屋根の形を、手で補う建物
        for lat, lon, form, rise in self.place.get('roofs', []):
            px, pz = self.plane.flat(lon, lat)
            for k in np.flatnonzero(shapely.contains_xy(found.shape, float(px), float(pz))):
                found.roof_shape[k], found.roof_height[k] = form, rise
        alike = same & (gap > 0.5 * area[best])
        # 高い建物では、測量がいちばん上まで届いていないことがある。地図に公称の高さがあれば、そこまで延ばす
        official = np.where(crowned > 0, crowned, np.where(alike, height[best], np.nan))
        storey = height[best] / floors[best]
        official = np.where(storey > np.where(np.isin(kinds[best], list(RESIDENTIAL)), 4.5, 6.5), np.nan, official)  # 階数のわりに高すぎるもの
        found.stretch(np.where((found.peak > 45) & (official > 1.03 * found.peak) & (official < 2.2 * found.peak), official, found.peak))
        # 測量で高さが抜けていて、地図にはあるもの。屋根の形まで地図に書かれた建物は、高いほうを取る
        lost = np.isnan(found.peak) | np.isin(found.roof_shape, survey.NAMED) & (known[best] > found.peak) & (known[best] < 1.4 * found.peak)
        found.peak = np.where(lost & alike, known[best], found.peak)
        found.roof = np.where(lost & alike & (known[best] >= 13), known[best], found.roof)
        found.keep(clear & (found.area > np.where(found.open, 40, 14)))  # 小さな物置や庇は省く
        return stay, found

    def measured_rows(self, found, peak):
        """測量の建物を、地図の建物と同じ形の表に直す"""
        owner, shape, height, low, roof, rise, step = found.pieces(peak)
        crest = np.zeros(len(peak))
        np.maximum.at(crest, owner, height)
        return {
            'shape': shape, 'height': height, 'low': low, 'top': peak[owner], 'area': found.area[owner],
            'use': np.where(found.open, 'roof', found.use)[owner], 'group': np.full(len(owner), '', dtype=object),
            'colour': found.facade_color[owner], 'material': found.facade_material[owner], 'roof': roof, 'rise': rise,
            'turn': np.where(step, np.nan, found.roof_direction[owner]),
            'x': found.x[owner], 'z': found.z[owner], 'part': step, 'crest': crest[owner], 'sure': np.ones(len(owner), bool), 'bare': np.zeros(len(owner), bool),
        }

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
                 np.where(home & (a > 110) | ~work & (luck < 0.35), FLATS, SHOP),
                 np.where(home | ~work & (luck < np.where(a > 700, 0.3, 0.6)), FLATS, np.where(luck < 0.8, OFFICE, SHOP)),
                 np.where(home | ~work & (luck < 0.45), FLATS, np.where(luck < 0.75, OFFICE, GLASS))],
                np.where(home, FLATS, np.where(luck < 0.35, OFFICE, GLASS)))
            kind = np.where(rows['sure'], self.used(h, a, use, luck, kind), kind)
        elif self.name == 'newyork':
            island = self.inside('manhattan', rows['x'], rows['z'])
            kind = np.select(
                [(h < 12) & ~island, h < 40, h < 100],
                [np.where(a < 260, HOUSE, np.where(luck < 0.5, MASONRY, SHED)),
                 np.where(luck < 0.88, MASONRY, SHOP),
                 np.where(luck < 0.68, MASONRY, np.where(luck < 0.85, OFFICE, GLASS))],
                np.where(luck < 0.42, MASONRY, np.where(luck < 0.55, OFFICE, GLASS)))
        else:
            old = self.historic(rows['x'], rows['z'])
            kind = np.select(
                [(h < 11) & (a < 260), (h < 34) & old, h < 60],
                [HOUSE, np.where((h > 11) & (luck < 0.86), STONE, SHOP), np.where(home | (luck < 0.6), FLATS, OFFICE)],
                np.where(home, FLATS, np.where(luck < 0.25, OFFICE, GLASS)))
            civic = np.isin(use, list(CIVIC)) | np.isin(group, ['civic', 'education', 'medical'])
            palace = old & (h > 11) & (h < 45) & (civic | (a > 3000) & ~home & ~work)
            for lat, lon, reach in self.place.get('palaces', []):
                x, z = self.plane.flat(lon, lat)
                palace |= np.hypot(rows['x'] - x, rows['z'] - z) < reach
            use = np.where(palace & np.isin(use, list(SHEDS)), '', use)
            kind = np.where(palace, PALACE, kind)
        kind = np.where(~rows['sure'] & (np.isin(use, list(SHEDS)) | (group == 'industrial')) | (a > 3000) & (h < 13) & ~home & ~(work & (self.name == 'tokyo')), SHED, kind)
        kind = np.where(np.isin(use, list(SACRED)) | (group == 'religious'), MONUMENT, kind)
        kind = np.where(rows['material'] == 'glass', GLASS, kind)
        stony = np.isin(rows['material'], ['brick', 'sandstone', 'limestone']) & (kind != MONUMENT)
        kind = np.where(stony & ((self.name == 'newyork') | (self.name == 'tokyo') & (use == 'train_station')), MASONRY, kind)  # 東京駅の赤煉瓦の駅舎
        for lat, lon, reach in self.place.get('monuments', []):
            x, z = self.plane.flat(lon, lat)
            kind = np.where(np.hypot(rows['x'] - x, rows['z'] - z) < reach, MONUMENT, kind)
        for lat, lon, reach, colour in self.place.get('stone', []):
            x, z = self.plane.flat(lon, lat)
            here = np.hypot(rows['x'] - x, rows['z'] - z) < reach
            kind = np.where(here, MASONRY, kind)
            rows['colour'] = np.where(here & (rows['colour'] == ''), colour, rows['colour'])
        # 壁のない屋根
        thin = (use == 'roof') & ~rows['part']
        rows['low'] = np.where(thin & (rows['low'] < 1), np.maximum(rows['height'] - 0.8, 2.5), rows['low'])
        return np.where((use == 'roof') & (rows['height'] - rows['low'] < 1.6), CANOPY, kind)

    def roofs(self, rows, kinds):
        """軒までの高さしか分からない建物に、屋根の分を足す。家の傾いた屋根と、石造りの街並みの屋根裏。
        足す高さは、地図に全体の高さも書かれている建物とくらべて決めた"""
        short, _ = buildings.sides(rows['shape'])
        more = np.select([kinds == HOUSE, np.isin(kinds, [STONE, PALACE])], [np.minimum(0.25 * short, 2.6), 1.2], 0) * rows['bare']
        for name in ('height', 'top', 'crest'):
            rows[name] = rows[name] + more

    def used(self, h, a, use, luck, other):
        """使い道が測量で分かっている東京の建物の、見た目の種類"""
        works = lambda low, glass: np.select([h < 14, h < 45], [np.where((h < 8) & (a < 110), HOUSE, np.where(luck < low, SHOP, OFFICE)), np.where((luck > glass) | (a < 300), OFFICE, GLASS)], np.where(luck < 0.35, OFFICE, GLASS))
        shed = np.where(((a > 250) | (h < 10)) & (h < 32), SHED, OFFICE)
        return np.select(
            [use == 'detached', use == 'apartments', use == 'shophouse', use == 'mixed', use == 'workhouse', use == 'office', use == 'hotel',
             np.isin(use, ['government', 'school']), np.isin(use, ['retail', 'mall']), np.isin(use, ['warehouse', 'factory', 'industrial', 'shed', 'train_station', 'greenhouse', 'grandstand'])],
            [np.where((h < 13) & (a < 260), HOUSE, FLATS), np.where((h < 9) & (a < 220), HOUSE, FLATS),
             np.where((h < 9) & (a < 120) & (luck < 0.55), HOUSE, np.where((h < 24) | (luck < 0.5), SHOP, FLATS)), np.where(h < 18, SHOP, FLATS),
             np.where((h < 10) & (a < 160), HOUSE, np.where(h < 18, SHOP, FLATS)), works(0.5, 0.14), works(0.3, 0.1), works(0.0, 0.04),
             np.where(h < 45, SHOP, np.where(luck < 0.55, OFFICE, GLASS)), shed], other)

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
                stand = rows['stand'][i]
                if np.isnan(stand):
                    stand = self.ground(np.array([c[0] for c in ring]), np.array([c[1] for c in ring])).min()
                low, high = max(0, rows['low'][i]), rows['height'][i]
                if high - low < 0.4:
                    high = low + 0.4
                colour = colour565(rows['colour'][i]) if rows['colour'][i] else None
                shape_code = ROOFS.get(rows['roof'][i], 0)
                roofed = shape_code or rows['roof'][i] == 'flat'
                flags = kinds[i] | (16 if low > 0 else 0) | (32 if colour is not None else 0) | (64 if len(snapped) > 1 else 0) | (128 if roofed or rows['part'][i] else 0)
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
                    out.byte(9, (shape_code if roofed else UNKNOWN) | (16 if not np.isnan(turn) else 0) | (32 if rows['part'][i] else 0))
                    out.whole(9, round(min(rise, high - low) * 4) if roofed else 0)
                    out.byte(9, 0 if np.isnan(turn) else int(turn / 360 * 256) % 256)
                    if rows['part'][i]:  # 同じ建物の部分に共通の番号
                        out.byte(9, int(abs(rows['x'][i]) * 7 + abs(rows['z'][i]) * 13) % 256)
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

    def stands(self, rows):
        """段に分けた建物の足もとは、いちばん低い段にそろえる。ほかの建物は NaN(描くときに、それぞれの外形から求める)"""
        stand = np.full(len(rows['shape']), np.nan)
        mine = np.flatnonzero(rows['sure'] & rows['part'])
        if len(mine) == 0:
            return stand
        points, back = shapely.get_coordinates(rows['shape'][mine], return_index=True)
        lowest = np.full(len(mine), np.inf)
        np.minimum.at(lowest, back, self.ground(points[:, 0], points[:, 1]))
        _, group = np.unique(np.stack([rows['x'][mine], rows['z'][mine]], 1), axis=0, return_inverse=True)
        group = group.ravel()
        together = np.full(group.max() + 1, np.inf)
        np.minimum.at(together, group, lowest)
        stand[mine] = together[group]
        return stand

    # ---- 全体 --------------------------------------------------------------
    def build(self):
        self.lines, self.network = roads.load(self)
        rows = self.buildings()
        kinds = self.looks(rows)
        self.roofs(rows, kinds)
        tint, palette = self.roof_colours(rows)
        far = np.maximum(np.abs(rows['x']), np.abs(rows['z'])) > HALF * 1000
        # 測量の外形は細かいので、空から見て分からないくらいまで角を減らす
        fine = np.minimum(np.where(far, 2.0, 1.0), 0.2 * np.sqrt(shapely.area(rows['shape'])))
        rows['shape'] = shapely.simplify(rows['shape'], np.where(rows['sure'], fine, np.where(far, 1.2, np.where(rows['crest'] >= TALL, 0.5, 0.35))))
        rows['stand'] = self.stands(rows)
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
        used = tall | (np.maximum(np.abs(cx + 0.5), np.abs(cz + 0.5)) < HALF)
        whole = len(np.unique(np.stack([rows['x'][used], rows['z'][used]], 1), axis=0))
        print(f'{self.name}: 1km四方の {len(chunks)} 枚で {at / 1e6:.2f} MB({count} 個、最大の1枚 {max(map(len, chunks)) / 1024:.0f} KB)、高い建物 {tall.sum()} 個で {len(data) / 1e6:.2f} MB。建物は {whole} 棟')


if __name__ == '__main__':
    City(sys.argv[1]).build()
