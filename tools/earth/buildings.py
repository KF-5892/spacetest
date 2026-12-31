"""建物の形と高さをそろえる。高さの分からない建物は、高さの分かっている建物から推定する"""
import numpy as np
import pyarrow.compute as pc
import shapely
from scipy.ndimage import map_coordinates
from scipy.spatial import cKDTree
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.model_selection import GroupKFold

KINDS = ['', 'house', 'detached', 'semidetached_house', 'terrace', 'apartments', 'residential', 'commercial', 'office', 'retail', 'public', 'civic', 'hotel',
         'school', 'university', 'hospital', 'industrial', 'warehouse', 'garage', 'garages', 'shed', 'roof', 'church', 'temple', 'shrine', 'train_station', 'service',
         'mall', 'shophouse', 'mixed', 'workhouse', 'government', 'factory']
# 航空写真から機械で推定した高さと、同じ建物の測量による軒の高さ(m)。パリの約10万棟をくらべた中央値で、高い建物ほど低く推定されている
MACHINE = 'Microsoft ML Buildings'
SEEN = [2.6, 3.6, 4.6, 5.5, 6.4, 7.4, 8.4, 9.5, 10.9, 12.8, 14.9, 16.9, 18.9, 21.6, 26.1, 31.6, 60]
REAL = [3.9, 4.7, 5.5, 6.2, 7.0, 8.3, 10.1, 11.8, 13.9, 15.4, 17.6, 20.7, 23.5, 27.1, 35.7, 44.6, 85]
ROADS = {'motorway': 1, 'trunk': 1, 'primary': 2, 'secondary': 3, 'tertiary': 4, 'unclassified': 5, 'residential': 5, 'living_street': 5, 'pedestrian': 5}


def numbers(table, name):
    return table.column(name).to_numpy(zero_copy_only=False).astype(float)


def machine(table):
    """高さが、機械による推定か。出どころは、高さだけのものがあればそれ、なければ建物全体のもの"""
    lists = table.column('sources').combine_chunks()
    row = pc.list_parent_indices(lists).to_numpy()
    entries = pc.list_flatten(lists)
    place = pc.fill_null(pc.struct_field(entries, 'property'), '')
    made = pc.equal(pc.struct_field(entries, 'dataset'), MACHINE).to_numpy(zero_copy_only=False)
    count = lambda chosen: np.bincount(row[chosen], minlength=len(table)) > 0
    mine = pc.match_substring(place, 'height').to_numpy(zero_copy_only=False)
    whole = pc.equal(place, '').to_numpy(zero_copy_only=False)
    return np.where(count(mine), count(mine & made), count(whole & made))


def flatten(table, plane):
    """緯度経度の形を、街の平面へ"""
    shapes = shapely.from_wkb(table.column('geometry').to_numpy(zero_copy_only=False))
    return shapely.transform(shapes, lambda c: np.stack(plane.flat(c[:, 0], c[:, 1]), 1))


def sampled(grid, cell, x, z):
    n = grid.shape[0]
    return map_coordinates(grid, [z / cell + n / 2, x / cell + n / 2], order=1, mode='nearest')


def sides(shapes):
    """囲む長方形の、短い辺と長い辺"""
    ring = shapely.get_coordinates(shapely.get_exterior_ring(shapely.oriented_envelope(shapes))).reshape(-1, 5, 2)
    a, b = np.hypot(*(ring[:, 1] - ring[:, 0]).T), np.hypot(*(ring[:, 2] - ring[:, 1]).T)
    return np.minimum(a, b), np.maximum(a, b)


def features(shapes, kinds, bulk, roads, known):
    """高さの手がかり。広さと形、使い道、人工衛星の測った高さ、近くの建物の高さ、前の道の広さ"""
    center = shapely.centroid(shapes)
    x, z = shapely.get_x(center), shapely.get_y(center)
    area = shapely.area(shapes)
    short, long = sides(shapes)
    columns = [np.log(area + 1), short, long, area / np.maximum(shapely.length(shapes) ** 2, 1), kinds.astype(float)]
    # 人工衛星の測った屋根の高さ(30m間隔なので、大きい建物ほど当たる)
    spread = np.array([[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]])
    tops = np.stack([sampled(bulk, 20, x + dx * short, z + dz * short) for dx, dz in spread])
    columns += [tops[0], tops.max(0), tops.mean(0)]
    around = np.stack([sampled(bulk, 20, x + 70 * np.cos(t), z + 70 * np.sin(t)) for t in np.arange(8) * np.pi / 4])
    columns += [around.mean(0), around.max(0)]
    # 高さの分かっている近くの建物。自分は除く
    at = np.stack([x, z], 1)
    have = np.where(~np.isnan(known))[0]
    distance, index = cKDTree(at[have]).query(at, k=13)
    near = known[have][index]
    mine = distance < 0.01
    weight = np.where(mine, 0, 1 / (distance + 8))
    columns += [(near * weight).sum(1) / weight.sum(1), np.where(mine, 1e9, distance).min(1)]
    size = np.abs(np.log(area[have][index] + 1) - np.log(area + 1)[:, None])
    alike = weight * np.exp(-2 * size)
    columns += [(near * alike).sum(1) / np.maximum(alike.sum(1), 1e-9)]
    # 建て込み具合
    tree = cKDTree(at)
    apart, others = tree.query(at, k=9)
    columns += [apart[:, 1], apart[:, 8], np.log(area[others[:, 1:]] + 1).mean(1)]
    # 近くの道。大通りに面した建物ほど高い
    for rank in (1, 2, 3, 4, 5):
        lines = roads[rank]
        found, gap = shapely.STRtree(lines).query_nearest(shapes, return_distance=True, all_matches=False)
        gaps = np.full(len(shapes), 999.0)
        gaps[found[0]] = gap
        columns.append(np.minimum(gaps, 999))
    return np.stack(columns, 1)


def guess(shapes, kinds, bulk, roads, known, rough, report=''):
    """分からない高さを推定して埋める。rough は、手本にしない(機械の推定による)もの"""
    have = ~np.isnan(known)
    if have.all():
        return known
    table = features(shapes, kinds, bulk, roads, known)
    rng = np.random.default_rng(1)
    rows = np.where(have & ~rough)[0]
    if len(rows) > 120000:
        rows = rng.choice(rows, 120000, replace=False)
    goal = np.log(np.clip(known[rows], 2, 700))
    # 高い建物を取り違えないよう、床面積の大きい建物に重みを付ける
    weight = np.sqrt(shapely.area(shapes[rows]) * np.exp(goal)) ** 0.7
    make = lambda: HistGradientBoostingRegressor(max_iter=260, learning_rate=0.07, max_leaf_nodes=40, min_samples_leaf=25, categorical_features=[4], random_state=0)
    if report:
        center = shapely.centroid(shapes[rows])
        block = (np.floor(shapely.get_x(center) / 700) * 1000 + np.floor(shapely.get_y(center) / 700)).astype(int)
        out = np.zeros(len(rows))
        for train, test in GroupKFold(3).split(rows, groups=block):
            out[test] = make().fit(table[rows[train]], goal[train], sample_weight=weight[train]).predict(table[rows[test]])
        real, fit = np.exp(goal), np.exp(out)
        for low, high in ((0, 8), (8, 15), (15, 30), (30, 60), (60, 700)):
            m = (real >= low) & (real < high)
            if m.any():
                print(f'  {report} 実際 {low}〜{high}m: {m.sum()}棟 推定の中央値 {np.median(fit[m]):.1f}(実際 {np.median(real[m]):.1f}) ずれの中央値 {np.median(np.abs(fit[m] / real[m] - 1)) * 100:.0f}%')
    model = make().fit(table[rows], goal, sample_weight=weight)
    return np.where(have, known, np.exp(model.predict(table)))
