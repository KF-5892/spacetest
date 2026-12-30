"""地面に描く物(道路・線路・公園・水面・木)と、高架の道路や橋"""
import collections

import numpy as np
import shapely
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from shapely.geometry import box as rectangle

import buildings
import ground
import sentinel

NEAR = 7400
MOTORWAY, TRUNK, PRIMARY, SECONDARY, TERTIARY, STREET, LANE, PLAZA, PATH, RAIL, TRAM, CROSSING = range(12)
CLASSES = {
    'motorway': MOTORWAY, 'trunk': TRUNK, 'primary': PRIMARY, 'secondary': SECONDARY, 'tertiary': TERTIARY,
    'residential': STREET, 'unclassified': STREET, 'living_street': STREET, 'service': LANE, 'pedestrian': PLAZA,
    'footway': PATH, 'path': PATH, 'cycleway': PATH, 'steps': PATH, 'bridleway': PATH, 'track': PATH,
    'standard_gauge': RAIL, 'narrow_gauge': RAIL, 'monorail': RAIL, 'light_rail': TRAM, 'tram': TRAM, 'funicular': TRAM,
}
# 車道の幅(m)。地図に幅の情報はほとんどないので、種類ごとのふつうの幅を使い、両側の建物の間に収める
WIDTHS = {
    'tokyo': [8.5, 13, 12.5, 11, 8.5, 5, 3.6, 6, 2.2, 3.4, 3.2, 4],
    'newyork': [11, 14, 16, 13, 11, 9.2, 4, 7, 2.6, 3.4, 3.2, 4],
    'paris': [13, 13, 13, 11, 9, 6.2, 3.6, 7, 2.2, 3.4, 3.2, 4],
}
WALK = [0, 3, 3, 3, 2.5, 1, 0, 0]  # 建物との間に空ける歩道の幅

# 地面の種類(src/world/city/groundmap.ts と同じ番号)
GRASS, WOOD, GARDEN, PITCH, PAVED, GRAVES, SAND, DIRT, PARKING, BALLAST, PLAY, TRACK, FIELD, PIER, PARK = range(1, 16)
AREAS = {
    'grass': GRASS, 'village_green': GRASS, 'recreation_ground': GRASS, 'grassland': GRASS, 'green': GRASS, 'fairway': GRASS, 'golf_course': GRASS, 'dog_park': GRASS,
    'park': PARK, 'nature_reserve': PARK, 'forest': WOOD, 'wood': WOOD, 'scrub': WOOD, 'shrubbery': WOOD, 'garden': GARDEN, 'flowerbed': GARDEN,
    'pitch': PITCH, 'pedestrian': PAVED, 'plaza': PAVED, 'cemetery': GRAVES, 'grave_yard': GRAVES, 'sand': SAND, 'beach': SAND, 'bunker': SAND,
    'construction': DIRT, 'brownfield': DIRT, 'greenfield': DIRT, 'parking': PARKING, 'parking_space': PARKING, 'railway': BALLAST, 'playground': PLAY,
    'track': TRACK, 'farmland': FIELD, 'meadow': FIELD, 'allotments': FIELD, 'pier': PIER, 'quay': PIER, 'breakwater': PIER,
}


def ranges(rules, key, wanted):
    """「道のりの何割から何割まで」と書かれた決まりのうち、wanted に当てはまる範囲"""
    out = []
    for rule in rules or []:
        if wanted(rule[key]):
            a, b = rule['between'] or (0.0, 1.0)
            out.append((a or 0.0, 1.0 if b is None else b))
    return out


def part(line, along, a, b):
    """折れ線 line(道のり along)の、a から b まで(割合)"""
    a, b = a * along[-1], b * along[-1]
    inner = line[(along > a + 0.01) & (along < b - 0.01)]
    ends = [[np.interp(s, along, line[:, 0]), np.interp(s, along, line[:, 1])] for s in (a, b)]
    return np.vstack([ends[0], inner, ends[1]])


def load(city):
    """道路と線路を、高架・地面・トンネルに分け、交差点で区切る"""
    columns = ['geometry', 'subtype', 'class', 'subclass', 'road_flags', 'rail_flags', 'level_rules', 'connectors']
    table, shapes = city.query('transportation', 'segment', NEAR, columns)
    data = table.select([c for c in columns if c != 'geometry']).to_pylist()
    codes = [CROSSING if d['subclass'] == 'crosswalk' else CLASSES.get(d['class'] or '', -1) for d in data]
    # 車の通る道が3方向以上に分かれる所を、交差点とする
    legs = collections.Counter()
    for d, code in zip(data, codes):
        if 0 <= code <= STREET:
            for c in d['connectors'] or []:
                legs[c['connector_id']] += 1 if c['at'] in (0.0, 1.0) else 2
    pieces = []
    for d, code, shape in zip(data, codes, shapes):
        if code < 0 or shape.geom_type != 'LineString':
            continue
        line = np.asarray(shape.coords)[:, :2]
        if np.abs(line).max(1).min() > NEAR:
            continue
        along = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(line, axis=0).T))])
        if along[-1] < 0.5:
            continue
        flags = (d['road_flags'] or []) + (d['rail_flags'] or [])
        bridge = ranges(flags, 'values', lambda v: 'is_bridge' in v)
        tunnel = ranges(flags, 'values', lambda v: 'is_tunnel' in v or 'is_indoor' in v)
        levels = [(r['value'], *((r['between'] or (0.0, 1.0)))) for r in d['level_rules'] or []]
        cuts = {0.0, 1.0}
        for a, b in bridge + tunnel:
            cuts |= {a, b}
        if bridge:
            for _, a, b in levels:
                cuts |= {a or 0.0, 1.0 if b is None else b}
        corners = set()
        if code <= TERTIARY:
            corners = {c['at'] for c in d['connectors'] or [] if legs[c['connector_id']] >= 3}
            cuts |= corners
        cuts = sorted(cuts)
        for a, b in zip(cuts, cuts[1:]):
            if (b - a) * along[-1] < 0.3:
                continue
            middle = (a + b) / 2
            if any(p < middle < q for p, q in tunnel):
                continue
            high = any(p < middle < q for p, q in bridge)
            level = max([v for v, p, q in levels if (p or 0) < middle < (1 if q is None else q)] or [1]) if high else 0
            pieces.append({'code': code, 'line': part(line, along, a, b), 'level': max(level, 1) if high else 0, 'ends': (a in corners, b in corners)})
    by_rank = collections.defaultdict(list)
    for d, shape in zip(data, shapes):
        rank = buildings.ROADS.get(d['class'] or '')
        if rank and d['subtype'] == 'road':
            by_rank[rank].append(shape)
    lines = {rank: np.array(by_rank[rank], dtype=object) for rank in (1, 2, 3, 4, 5)}
    return lines, pieces


class Surface:
    def __init__(self, city):
        self.city = city
        self.trees()
        self.water()
        self.areas()
        self.roads()

    # ---- 木 ----------------------------------------------------------------
    def trees(self):
        city = self.city
        table, shapes = city.query('base', 'land', NEAR, ['geometry', 'subtype', 'class'])
        self.land = (table, shapes)
        kinds = np.array(table.column('class').to_pylist(), dtype=object)
        spots = [shapely.get_coordinates(shapes[(kinds == 'tree') & (shapely.get_type_id(shapes) == 0)])]
        for row in shapes[(kinds == 'tree_row') & (shapely.get_type_id(shapes) == 1)]:
            spots.append(shapely.get_coordinates(shapely.line_interpolate_point(row, np.arange(3, max(row.length, 4), 8))))
        self.spots = np.concatenate(spots)
        half, size = ground.PICTURES[0]
        shade = sentinel.cover(city.plane, half, size, sentinel.TREES)
        cells = size // 2  # 20m おき
        self.shade = np.round(shade.reshape(cells, 2, cells, 2).mean((1, 3)) * 15).astype(np.uint8)

    # ---- 水面 --------------------------------------------------------------
    def water(self):
        city = self.city
        table, shapes = city.query('base', 'water', 12800, ['geometry', 'subtype', 'class'])
        kinds = np.array([c or '' for c in table.column('class').to_pylist()], dtype=object)
        solid = np.isin(shapely.get_type_id(shapes), [3, 6]) & ~np.isin(kinds, ['swimming_pool', 'wastewater', 'sea', 'bay', 'strait', 'fairway', 'shoal', 'cape'])
        frame = rectangle(-NEAR, -NEAR, NEAR, NEAR)
        solid &= shapely.intersects(shapes, frame)
        clipped = shapely.intersection(shapely.make_valid(shapes[solid]), frame)
        whole = shapely.union_all(shapely.buffer(clipped, 0.4, quad_segs=1))
        pools = [p for p in getattr(shapely.simplify(whole, 0.8), 'geoms', [whole]) if p.area > 60]
        self.pools = np.array(pools, dtype=object)
        levels = []
        for pool in pools:
            shore = np.asarray(pool.exterior.coords)
            level = np.percentile(city.ground(shore[:, 0], shore[:, 1]), 20) - 1.4
            # 広い水面は海か川につながっているとみなす。小さい池は、まわりの地面のすぐ下にある
            levels.append(city.base if pool.area > 120000 and level < city.base + 9 else max(level, city.base))
        self.levels = np.array(levels)

    # ---- 公園など ----------------------------------------------------------
    def areas(self):
        shapes, codes = [], []
        sources = [self.city.query('base', 'land_use', NEAR, ['geometry', 'subtype', 'class']), self.land,
                   self.city.query('base', 'infrastructure', NEAR, ['geometry', 'subtype', 'class'])]
        for table, found in sources:
            kinds = [AREAS.get(c or '', 0) for c in table.column('class').to_pylist()]
            solid = np.isin(shapely.get_type_id(found), [3, 6]) & (np.array(kinds) > 0)
            shapes.append(found[solid])
            codes.append(np.array(kinds)[solid])
        shapes, codes = np.concatenate(shapes), np.concatenate(codes)
        shapes = shapely.make_valid(shapely.simplify(shapes, 0.7))
        size = shapely.area(shapes)
        order = np.argsort(-size)
        order = order[(size[order] > 40) & (size[order] < 2e7)]
        self.plots, self.plot_codes = shapes[order], codes[order]
        self.plot_tree = shapely.STRtree(self.plots)

    # ---- 道路 --------------------------------------------------------------
    def roads(self):
        city = self.city
        flat = [p for p in city.network if not p['level']]
        self.raised = [p for p in city.network if p['level']]
        table = city.query('buildings', 'building', 12800, ['id', *buildings_columns()])[1]
        walls = shapely.STRtree(table)
        usual = WIDTHS[city.name]
        shapes = np.array([shapely.LineString(p['line']) for p in flat], dtype=object)
        # 道の途中の何点かで、いちばん近い建物までの距離を測る
        probes = np.stack([shapely.line_interpolate_point(shapes, t, normalized=True) for t in (0.15, 0.35, 0.5, 0.65, 0.85)], 1)
        found, gap = walls.query_nearest(probes.ravel(), max_distance=30, return_distance=True, all_matches=False)
        gaps = np.full(probes.size, 30.0)
        gaps[found[0]] = gap
        gaps = np.median(gaps.reshape(probes.shape), 1)
        for p, room in zip(flat, gaps):
            code = p['code']
            width = usual[code]
            if code <= STREET:
                free = 2 * (room - WALK[code])
                width = np.clip(free, 0.55 * width, 1.35 * width)
            elif code == LANE:
                width = np.clip(2 * room, 2.4, width)
            p['width'] = width
        self.flat, self.shapes = flat, shapes
        self.road_tree = shapely.STRtree(shapes)

    def pack(self, tx, tz):
        """1km 四方の、[道路, 種類のある地面, 水面, 木] """
        from city import STEP, Bytes, interleave
        x0, z0 = tx * 1000, tz * 1000
        frame = rectangle(x0, z0, x0 + 1000, z0 + 1000)
        origin = np.array([x0, z0])

        out = Bytes(4)
        last = (0, 0)
        found = self.road_tree.query(frame, predicate='intersects')
        codes = np.array([self.flat[i]['code'] for i in found])
        for i in found[np.argsort(codes, kind='stable')] if len(found) else []:
            piece = self.flat[i]
            inside = shapely.intersection(shapely.simplify(self.shapes[i], 0.25), rectangle(x0 - 6, z0 - 6, x0 + 1006, z0 + 1006))
            for line in getattr(inside, 'geoms', [inside]):
                if line.geom_type != 'LineString' or line.length < 0.5:
                    continue
                q = np.round((np.asarray(line.coords) - origin) / STEP).astype(int)
                q = q[np.concatenate([[True], np.any(q[1:] != q[:-1], 1)])]
                if len(q) < 2:
                    continue
                starts = np.hypot(*(np.asarray(line.coords)[0] - piece['line'][0])) < 1
                ends = np.hypot(*(np.asarray(line.coords)[-1] - piece['line'][-1])) < 1
                out.byte(0, piece['code'] | (32 if piece['ends'][0] and starts else 0) | (64 if piece['ends'][1] and ends else 0))
                out.byte(1, min(255, round(piece['width'] * 4)))
                out.whole(2, len(q))
                last = out.path(3, q, last)
        roads = out.done()

        plots = self.rings([(self.plots[i], self.plot_codes[i]) for i in np.sort(self.plot_tree.query(frame, predicate='intersects'))], frame, origin)
        wet = shapely.intersects(self.pools, frame) if len(self.pools) else []
        pools = self.rings([(pool, round(level * 4)) for pool, level, hit in zip(self.pools, self.levels, wet) if hit], frame, origin)

        out = Bytes(2)
        inside = np.all((self.spots >= origin) & (self.spots < origin + 1000), 1)
        q = np.floor((self.spots[inside] - origin) / 0.5).astype(int)
        q = np.unique(q, axis=0)
        q = q[np.argsort(interleave(q[:, 0], q[:, 1]))]
        out.path(0, q)
        i, j = 512 + tx * 50, 512 + tz * 50
        out.lanes[1] += self.shade[j:j + 50, i:i + 50].tobytes()
        return [roads, plots, pools, out.done()]

    def rings(self, items, frame, origin):
        from city import STEP, Bytes
        out = Bytes(3)
        last = (0, 0)
        for shape, code in items:
            inside = shapely.intersection(shape, frame)
            for polygon in getattr(inside, 'geoms', [inside]):
                if polygon.geom_type != 'Polygon' or polygon.area < 20:
                    continue
                rings = [polygon.exterior, *[r for r in polygon.interiors if shapely.Polygon(r).area > 20]]
                snapped = [np.round((np.asarray(r.coords)[:-1] - origin) / STEP).astype(int) for r in rings]
                snapped = [q[np.any(q != np.roll(q, 1, 0), 1)] for q in snapped]
                if len(snapped[0]) < 3:
                    continue
                snapped = [q for q in snapped if len(q) >= 3]
                out.whole(0, code)
                out.whole(1, len(snapped))
                for q in snapped:
                    out.whole(1, len(q))
                    last = out.path(2, q, last)
        return out.done()

    # ---- 高架 --------------------------------------------------------------
    def elevated(self):
        """高架の道路や線路、橋。地面につながる端から、坂の急さの限りで持ち上げる"""
        from city import Bytes
        city = self.city
        usual = WIDTHS[city.name]
        steep = [0.045, 0.06, 0.06, 0.06, 0.06, 0.07, 0.08, 0.1, 0.14, 0.03, 0.04, 0.1]
        lift = lambda code, level: (12 if code == MOTORWAY else 7.5 if code in (RAIL, TRAM) else 5.2 if code >= PLAZA else 6.2) + (level - 1) * (7 if code == MOTORWAY else 6)
        nodes, at = {}, []

        def node(p):
            key = (round(p[0] * 5), round(p[1] * 5))
            if key not in nodes:
                nodes[key] = len(at)
                at.append(p)
            return nodes[key]

        paths, rows, columns, lengths = [], [], [], []
        slope_of, want_of = {}, {}
        for piece in self.raised:
            line = shapely.segmentize(shapely.LineString(piece['line']), 25)
            ids = [node(p) for p in np.asarray(line.coords)]
            ids = [a for a, b in zip(ids, [-1, *ids]) if a != b]
            if len(ids) < 2:
                continue
            paths.append((piece, ids))
            for a, b in zip(ids, ids[1:]):
                rows.append(a)
                columns.append(b)
                lengths.append(max(np.hypot(*(np.subtract(at[a], at[b]))), 0.1) * steep[piece['code']])
            for i in ids:
                want_of[i] = max(want_of.get(i, 0), lift(piece['code'], piece['level']))
        at = np.array(at)
        count = len(at)
        floor = city.ground(at[:, 0], at[:, 1])
        want = np.array([want_of[i] for i in range(count)])
        over = np.zeros(count, bool)
        if len(self.pools):
            hit = shapely.STRtree(self.pools).query(shapely.points(at), predicate='within')
            over[hit[0]] = True
            floor[hit[0]] = np.minimum(floor[hit[0]], self.levels[hit[1]] + 1.5)
        for lat, lon, reach, clear in city.place.get('bridges', []):
            x, z = city.plane.flat(lon, lat)
            near = np.hypot(at[:, 0] - x, at[:, 1] - z) < reach
            want[near] = np.maximum(want[near], clear)
        touching = {(round(p[0] * 5), round(p[1] * 5)) for piece in self.flat for p in (piece['line'][0], piece['line'][-1])}
        use = np.bincount(np.array([i for _, ids in paths for i in (ids[0], ids[-1])]), minlength=count)
        middle = np.zeros(count, bool)
        for _, ids in paths:
            middle[ids[1:-1]] = True
        grounded = np.array([(round(p[0] * 5), round(p[1] * 5)) in touching for p in at]) | (use == 1) & ~middle
        grounded &= ~over
        graph = coo_matrix((np.r_[lengths, lengths], (np.r_[rows, columns], np.r_[columns, rows])), (count, count)).tocsr()
        climb = dijkstra(graph, indices=np.where(grounded)[0], min_only=True) if grounded.any() else np.full(count, 1e9)
        height = floor + np.minimum(want, climb)
        # 折れ目をならす。地面につながる端は動かさない
        rows, columns = np.array(rows), np.array(columns)
        for _ in range(40):
            total, weight = np.zeros(count), np.zeros(count)
            for a, b in ((rows, columns), (columns, rows)):
                np.add.at(total, a, height[b])
                np.add.at(weight, a, 1)
            mean = total / np.maximum(weight, 1)
            height = np.where(grounded, height, np.maximum(0.5 * height + 0.5 * mean, floor + np.minimum(want, climb) * 0.6))
        out = Bytes(5)
        last, level = (0, 0), 0
        for piece, ids in paths:
            if np.abs(at[ids]).max(1).min() > NEAR:
                continue
            out.byte(0, piece['code'])
            out.byte(1, min(255, round(usual[piece['code']] * 4)))
            out.whole(2, len(ids))
            last = out.path(3, np.round(at[ids] * 4).astype(int), last)
            for i in ids:
                h = round(height[i] * 4)
                out.signed(4, (h - level) * 2 + (1 if over[i] else 0))
                level = h
        print(f'高架と橋 {len(paths)} 本。最も高い所は地面から {np.max(height - floor):.0f} m')
        return out.done()


def buildings_columns():
    from city import BUILDING
    return [*BUILDING, 'has_parts']
