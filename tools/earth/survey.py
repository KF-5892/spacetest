"""測量で得た建物を、地図の建物と組み合わせる

高さと外形は測量の値を使う。測量のあとに建った物と、部分ごとの形まで地図に描かれている物は、地図から取る。
屋根の面ごとの高さが分かる建物は、低層部と塔のような段に分ける。
"""
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

import numpy as np
import shapely
import shapely.affinity

FLAT = 'flat'
NAMED = ['hipped', 'half_hipped', 'gabled', 'saltbox', 'gambrel', 'mansard', 'dome', 'onion', 'skillion', 'round', 'pyramidal']
HALLS = ['temple', 'shrine']
NEAR = 7000  # 低い建物まで描く範囲(m)


def overlaps(a, b):
    """重なる組。[a の番号, b の番号, 重なる面積]"""
    i, j = shapely.STRtree(b).query(a, predicate='intersects')
    with ThreadPoolExecutor(4) as pool:
        areas = list(pool.map(lambda k: shapely.area(shapely.intersection(a[i[k]], b[j[k]])), np.array_split(np.arange(len(i)), 64)))
    return i, j, np.concatenate(areas)


class Survey:
    def __init__(self, found, faces, heights):
        """found は plateau.buildings() の戻り値。faces と heights は、屋根の面とその高さ"""
        self.__dict__.update(found)
        self.area = shapely.area(self.shape)
        center = shapely.centroid(self.shape)
        self.x, self.z = shapely.get_x(center), shapely.get_y(center)
        # 建物ごとに、屋根の面を集める
        i, j = shapely.STRtree(shapely.point_on_surface(faces)).query(self.shape, predicate='contains')
        order = np.argsort(i, kind='stable')
        self.faces, self.heights, self.face = faces, heights, j[order]
        self.count = np.bincount(i, minlength=len(self.shape))
        self.first = np.concatenate([[0], np.cumsum(self.count)[:-1]])
        size = shapely.area(faces)
        cover = np.bincount(i, weights=size[j], minlength=len(self.shape)) / np.maximum(self.area, 1)
        top = np.zeros(len(self.shape))
        wide = size[j] > np.minimum(8, 0.2 * self.area[i])
        np.maximum.at(top, i[wide], heights[j[wide]])
        # 高さが抜けている建物は、屋根の面の高さで補う
        lost = np.isnan(self.peak) & (cover > 0.7) & (top > 2.5)
        self.peak = np.where(lost, top, self.peak)
        self.top, self.scale = top, np.ones(len(top))  # 屋根の面のいちばん高い所と、その高さに掛ける値
        # 屋根の面のほうが古く、建て替わっていることがある。高さの合わない所では使わない
        fits = (cover > 0.7) & (cover < 1.5) & (top > 0.72 * self.peak) & (top < 1.35 * self.peak) & ~self.open
        # 屋上の高さ。屋根の面を高いほうから足して、面積の半分に届く所
        down = self.face[np.lexsort((-heights[self.face], i[order]))]
        total = np.concatenate([[0], np.cumsum(size[down])])
        half = np.searchsorted(total[1:], (total[self.first] + total[self.first + self.count]) / 2)
        main = heights[down[np.minimum(half, len(down) - 1)]]
        # 低層部まで塔と同じ高さの箱にした、大まかな面もある。中央値と食い違うものは使わない
        rough = (self.count < 10) & (main > 0.7 * self.peak) & (self.roof < 0.5 * self.peak)
        self.shaped = fits & (self.count > 1) & ((self.peak >= 12) | (self.area >= 400)) & ~rough
        self.main = np.where(self.shaped, main, np.nan)
        print(f'測量の建物 {len(self.shape)} 棟。高さあり {np.mean(~np.isnan(self.peak)) * 100:.0f}%(屋根の面で補ったもの {lost.sum()} 棟)、屋根の形あり {self.shaped.sum()} 棟')

    def keep(self, chosen):
        """chosen の建物だけを残す。屋根の面の一覧は、番号で引くのでそのまま"""
        for name, value in self.__dict__.items():
            if isinstance(value, np.ndarray) and name not in ('faces', 'heights', 'face') and len(value) == len(chosen):
                self.__dict__[name] = value[chosen]

    def stretch(self, peak):
        """いちばん高い所を peak まで延ばす。屋根の高さの中央値と、屋根の面の高さも合わせて延ばす"""
        longer = peak > self.peak
        self.roof = np.where(longer, self.roof * peak / self.peak, self.roof)
        self.scale = np.where(longer & self.shaped, peak / np.maximum(self.top, 1), self.scale)
        self.peak = peak
        print(f'地図の公称の高さまで延ばした {longer.sum()} 棟')

    def pieces(self, peak):
        """建物を、描く形に直す。peak はいちばん高い所(分からないものは推定した高さ)。
        戻り値は、持ち主の番号・外形・高さ・下の端・屋根の形・屋根の高さ・段の1つか、の列。
        平らな屋根で屋根の高さが 1 のものは、階段室などまで形に含まれている印"""
        roof = np.where(np.isnan(self.roof), 0.92 * peak, np.minimum(self.roof, peak))
        slope = np.where(np.isnan(self.roof), 0.3 * peak, 2 * (peak - roof))  # 傾いた屋根なら、中央値は軒と棟の真ん中になる
        # 平らな屋上の高さ。高い塔や煙突では、吹き抜けや低い部分のために、中央値が屋上より低く出る
        tower = (peak >= 60) & ((roof > 0.7 * peak) | (roof > 0.5 * peak) & (self.area < 1200) | (self.area < 400))
        flat = np.where(np.isnan(self.main), np.where(tower, np.maximum(roof, 0.95 * peak), roof), np.minimum(self.main * self.scale, peak))
        out = []

        def add(k, shape, height, low=0.0, form='', rise=np.nan, step=False):
            out.append((k, shape, height, low, form, rise, step))

        def stack(k, tower, height, podium):
            add(k, tower, height, podium - 0.5, FLAT, 1.0, True)
            add(k, self.shape[k], podium, 0.0, FLAT, 1.0, True)

        small = (peak < 13) & (self.area < 260) & ~self.open
        named = np.isin(self.roof_shape, NAMED)
        # 寺や神社のお堂は、大きな瓦屋根にする
        hall = np.isin(self.use, HALLS) & ~named & ~self.open & (slope > 0.12 * peak)
        crowned = np.array([c is not None for c in self.crown]) & ~named & ~self.open
        # 小さい家は、屋根の高さの中央値といちばん高い所の差から、傾いた屋根か平らな屋根かを決める
        pitched = small & ~self.sturdy & ((peak - roof > 0.4) | np.isnan(self.roof)) & ~named & ~hall
        rest = ~(named | hall | crowned)
        # 遠くの低い建物は、段に分けても見分けがつかない
        fine = (np.maximum(np.abs(self.x), np.abs(self.z)) < NEAR) | (peak >= 45)
        levels = self.tiers(np.flatnonzero(self.shaped & rest & fine))
        rest[[k for k in levels]] = False
        # 屋根の形は分からないが、中央値よりずっと高い所がある建物は、真ん中に一段高い所を作る
        stepped = rest & fine & ~pitched & ~self.open & (peak - flat > np.maximum(8, 0.3 * peak)) & (self.area > 200) & (peak > 15)
        for k in np.flatnonzero(named):
            add(k, self.shape[k], peak[k], form=self.roof_shape[k], rise=self.roof_height[k] if self.roof_height[k] > 0 else np.clip(slope[k], 1.5, 0.6 * peak[k]))
        for k in np.flatnonzero(hall):
            shape = self.shape[k]
            if self.crown[k] is not None:  # お堂だけの外形が地図にある。まわりの低い建物は、別に描く
                rim = clean(shape.difference(self.crown[k].buffer(0.5)), 40)
                if not rim.is_empty:
                    add(k, rim, min(0.4 * peak[k], 9))
                shape = self.crown[k]
            add(k, shape, peak[k], form='hipped', rise=np.clip(slope[k], 0.3 * peak[k], 0.55 * peak[k]))
        for k in np.flatnonzero(crowned & ~hall):
            others = self.others[k] or []
            wide = self.crown[k].area + sum(shape.area for shape, _ in others) > 0.15 * self.area[k]
            podium = min(25, 0.2 * peak[k]) if wide and roof[k] > 0.5 * peak[k] else roof[k]
            stack(k, self.crown[k], peak[k], podium)
            for shape, height in others:
                if height > podium + 5:
                    add(k, shape, height, podium - 0.5, FLAT, 1.0, True)
        for k, parts in levels.items():
            for shape, height in parts:
                add(k, shape, height, 0.0, FLAT, 1.0, True)
        for k in np.flatnonzero(stepped):
            tower = middle(self.shape[k], np.clip(0.2 + 0.4 * (1 - flat[k] / peak[k]), 0.2, 0.4), 2000 if self.use[k] == 'apartments' else 4500)
            if tower is None:
                add(k, self.shape[k], flat[k])
            else:
                stack(k, tower, peak[k], flat[k])
        for k in np.flatnonzero(rest & ~stepped):
            top = peak[k] if pitched[k] or self.open[k] else flat[k]
            add(k, self.shape[k], top, form=FLAT if small[k] and not pitched[k] else '')
        print(f'描き方: 段に分けた {len(levels)} 棟、塔の外形が地図にある {(crowned & ~hall).sum()} 棟、真ん中を高くした {stepped.sum()} 棟、お堂 {hall.sum()} 棟、'
              f'屋根の形が地図にある {named.sum()} 棟、小さい建物の屋根は 傾き {pitched.sum()}・平ら {(small & rest & ~pitched).sum()} 棟')
        columns = [np.array(c) for c in zip(*[(p[0], *p[2:]) for p in out])]
        shape = np.empty(len(out), object)
        shape[:] = [p[1] for p in out]
        return [columns[0], shape, *columns[1:]]

    def tiers(self, rows):
        """屋根の形が分かる建物を、段に分ける。{番号: [形, 高さ] の一覧}。分けるまでもない建物は入らない"""
        jobs = [(self.shape[k], *(lambda f: (self.faces[f], self.heights[f] * self.scale[k]))(self.face[self.first[k]:self.first[k] + self.count[k]])) for k in rows]
        with ProcessPoolExecutor(4) as pool:
            made = list(pool.map(tiers, jobs, chunksize=100))
        return {k: levels for k, levels in zip(rows, made) if levels}


def middle(shape, share, most=np.inf):
    """外形の真ん中あたりに収まる長方形。share は、囲む長方形に対する面積の割合、most は面積の上限。収まらなければ None"""
    shape = max(getattr(shape, 'geoms', [shape]), key=lambda p: p.area)
    inside, frame = shape.buffer(-0.5), shapely.oriented_envelope(shape)
    if inside.is_empty or frame.geom_type != 'Polygon':
        return None
    # 重心に近い所から順に試す
    corner, one, _, other = np.asarray(frame.exterior.coords)[:4]
    steps = np.linspace(0.2, 0.8, 7)
    spots = np.array([shape.centroid.coords[0], *(corner + (one - corner) * u + (other - corner) * v for u in steps for v in steps)])
    spots = spots[np.argsort(np.hypot(*(spots - spots[0]).T), kind='stable')]
    shapely.prepare(inside)
    center = frame.centroid
    share = min(share, most / frame.area)
    for size in (1, 0.8, 0.62, 0.45):
        tower = shapely.affinity.scale(frame, size * share ** 0.5, size * share ** 0.5)
        if tower.area <= 25:
            return None
        ring = np.asarray(tower.exterior.coords) - (center.x, center.y)
        towers = shapely.polygons(spots[:, None] + ring[None])
        fits = np.flatnonzero(shapely.contains(inside, towers))
        if len(fits):
            return towers[fits[0]]
    return None


def clean(shape, least):
    """細いすき間と細い張り出し、小さすぎる切れ端と穴をなくす"""
    shape = shape.buffer(0.5, join_style='mitre').buffer(-1.3, join_style='mitre').buffer(0.8, join_style='mitre')
    parts = [shapely.Polygon(p.exterior, [r for r in p.interiors if shapely.Polygon(r).area > 25]) for p in getattr(shape, 'geoms', [shape]) if p.geom_type == 'Polygon' and p.area > least]
    return shapely.union_all(parts) if parts else shapely.Polygon()


def tiers(job):
    """屋根の面を高いほうから順に集め、高さの近いものを1つの段にする。段どうしは重ならない。
    階段室くらいの小さな出っぱりしかない建物は、分けずに空の一覧を返す"""
    footprint, faces, heights = job
    footprint = shapely.simplify(footprint, 0.4).buffer(0)
    order = np.argsort(-heights)
    faces, heights = faces[order], heights[order]
    size = shapely.area(faces)
    peak = heights[size > min(8, 0.2 * footprint.area)].max()
    towering = peak >= 60
    least = max(12, (0.03 if towering else 0.08) * footprint.area)
    out, done, taken = [], shapely.Polygon(), 0
    average = lambda part: float(np.average(heights[part], weights=np.maximum(size[part], 0.01)))
    k = 0
    while k < len(faces) and heights[k] > 2.2 and len(out) < 6:
        near = heights[k:] > heights[k] - (max(3, 0.05 * heights[k]) if towering else max(3.5, 0.12 * heights[k]))
        end = k + int(near.sum())
        region = clean(clean(shapely.union_all(shapely.make_valid(faces[taken:end])), least).difference(done), least)
        if region.area > least:
            out.append((region, average(slice(taken, end))))
            done, taken = done.union(region), end
        k = end
    if not out:
        return []
    rest = clean(footprint.difference(done), least)
    if rest.area > least:
        low = average(slice(taken, None)) if taken < len(faces) else out[-1][1]
        if low > 2.2:
            out.append((rest, low))
    # いちばん広い段と高さの大きく違う所が、どれだけあるか
    areas, highs = np.array([shape.area for shape, _ in out]), np.array([high for _, high in out])
    main = highs[np.argmax(areas)]
    apart = areas[np.abs(highs - main) > (max(4, 0.06 * peak) if towering else max(5, 0.15 * peak))].sum() / areas.sum()
    if apart < (0.05 if towering else 0.14 if peak >= 45 else 0.2):
        return []
    # となりの段との間に、すき間が見えないようにする
    edge = footprint.buffer(0.1, join_style='mitre')
    out = [(shapely.simplify(shapely.simplify(shape, 0.7).buffer(0.3, join_style='mitre').intersection(edge), 0.7), high) for shape, high in out]
    return [(polygon, high) for shape, high in out for polygon in getattr(shape, 'geoms', [shape]) if polygon.geom_type == 'Polygon' and polygon.area > 12]


def newer(shapes, area, known, crest, named, sites, survey):
    """測量より地図を優先する建物。crest は部分ごとの高さの最大、named は屋根の形が書かれているか、sites は工事中の土地。
    戻り値は [地図の建物を残すか, 測量の建物を残すか, 重なりの組]"""
    i, j, shared = overlaps(shapes, survey.shape)
    cover = np.bincount(i, weights=shared, minlength=len(shapes)) / np.maximum(area, 1)
    high = np.zeros(len(shapes))
    main = shared > 0.25 * np.minimum(area[i], survey.area[j])
    np.maximum.at(high, i[main], np.nan_to_num(survey.peak[j[main]]))
    height = np.nan_to_num(known)
    best = np.maximum(height, crest)
    stay = cover < 0.3
    rebuilt = (best >= 20) & (best > 1.35 * high) & (high > 0)
    # 工事中に測ったものなど、測量に高さがなく、外形も合わないもの
    fits = np.zeros(len(shapes), bool)
    fits[i[shared > 0.6 * np.maximum(area[i], survey.area[j])]] = True
    rebuilt |= (height >= 20) & (high == 0) & ~fits
    # 部分ごとの高さが書かれていて、測量とも合うもの
    drawn = (crest > 0.85 * high) & (crest < 1.35 * high) | (crest > 0) & (high == 0)
    # 屋根の形まで書かれていて、測量ではとなりの塔などと一続きになっているもの
    drawn |= named & (height > 0) & (np.abs(height / np.maximum(high, 1) - 1) > 0.3)
    print(f'地図を優先: 測量にない {stay.sum()} 棟、建て替わった {(rebuilt & ~stay).sum()} 棟、部分ごとの形がある {(drawn & ~stay & ~rebuilt).sum()} 棟')
    stay |= rebuilt | drawn
    # 測量の塔が、地図の低い建物に押しのけられないようにする
    over = stay[i] & ~((survey.peak[j] >= 45) & (best[i] < 0.5 * survey.peak[j]))
    hidden = np.bincount(j[over], weights=shared[over], minlength=len(survey.shape)) / np.maximum(survey.area, 1)
    # 測量のあとに取り壊されたもの。いまの地図では、建物がなく、工事中の土地になっている
    mapped = np.bincount(j, weights=shared, minlength=len(survey.shape)) / np.maximum(survey.area, 1)
    at, _, over = overlaps(survey.shape, sites)
    gone = (np.bincount(at, weights=over, minlength=len(survey.shape)) > 0.5 * survey.area) & (mapped < 0.5)
    clear = (hidden < 0.4) & ~gone
    # 覆っていた測量の建物を使わないことになった所は、地図の建物に戻す
    left = np.bincount(i[clear[j]], weights=shared[clear[j]], minlength=len(shapes)) / np.maximum(area, 1)
    print(f'取り壊された {gone.sum()} 棟を除く。地図の建物に戻す {(~stay & (left < 0.3)).sum()} 棟')
    return stay | (left < 0.3), clear, (i, j, shared)


def crowns(shapes, area, height, official, hall, survey, pairs):
    """測量では低層部と一続きの建物で、塔やお堂だけの外形が地図にあれば、それを取り出す。
    戻り値は [いちばん高い塔の外形, 地図に書かれたその高さ(なければ 0), ほかの塔の (外形, 高さ) の一覧]"""
    i, j, shared = pairs
    inside = shared > 0.8 * area[i]
    tall, told = np.nan_to_num(height[i]), ~np.isnan(official[i])
    out, others, tops = np.full(len(survey.shape), None, object), np.full(len(survey.shape), None, object), np.zeros(len(survey.shape))
    enough = np.where(told, 0.8, 0.65)  # 階数だけのものは、低めに見積もられている
    joined = inside & (survey.peak[j] >= 45) & (survey.area[j] > 600) & ~survey.shaped[j]
    tower = joined & (tall > enough * survey.peak[j]) & (area[i] > np.where(told, 20, 0.04 * survey.area[j])) & (area[i] < 0.72 * survey.area[j])
    for k in np.unique(j[tower]):
        a = i[tower & (j == k)]
        best = a[np.lexsort((area[a], np.nan_to_num(official[a])))[-1]]  # 公称の高さがいちばん高いもの。同じなら、広いもの
        out[k], tops[k] = shapes[best], np.nan_to_num(official[best])
        others[k] = [(shapes[b], height[b]) for b in i[joined & (j == k) & (tall > 30)] if b != best]
    for k in np.unique(j[inside & hall[i] & (area[i] > 100)]):
        shape = shapely.union_all(shapes[i[inside & hall[i] & (area[i] > 100) & (j == k)]])
        shape = max(getattr(shape, 'geoms', [shape]), key=lambda p: p.area)
        if out[k] is None and 0.04 * survey.area[k] < shape.area < 0.85 * survey.area[k]:
            out[k] = shape
    return out, tops, others
