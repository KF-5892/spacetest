"""公開されている地質図から、単元(同じ成り立ち・同じ時代の土地)の番号の升目を作る。

  python geology.py <元のファイルを展開したフォルダー> ../../public/planets [moon mars …]

元のファイル(展開して、天体の名前のフォルダーに置く):
  moon      https://asc-astropedia.s3.us-west-2.amazonaws.com/Moon/Geology/Ancillary/unified_geologic_map_of_the_moon_raster.zip
  mars      https://pubs.usgs.gov/sim/3292/downloads/sim3292_database.zip
  io        https://asc-astropedia.s3.us-west-2.amazonaws.com/Io/Geology/Io_SIM3168_Database.zip
  ganymede  https://pubs.usgs.gov/sim/3237/downloads/Ganymede_SIM3237_Database.zip
  europa    https://pubs.usgs.gov/sim/3513/sim3513_gis.zip
  mercury   https://asc-astropedia.s3.us-west-2.amazonaws.com/Mercury/Geology/Mercury_5M_GeologicMaps_v3.zip

出来上がりは、4096×2048升(1行目が北、左の端が東経−180度)に、1升1バイトで番号を並べ、deflate で縮めたもの。
番号は下の UNITS の順(1から)で、0は地質図のない所。同じ順の一覧が src/sky/strata.ts にあり、check_geology.mjs で確かめる。
1升を3×3の点で調べ、いちばん多い単元にする。図の継ぎ目や極の細い隙間は、いちばん近い単元で埋める。
"""
import glob
import re
import struct
import sys
import warnings
import zlib
from pathlib import Path

import numpy as np
import pyogrio
import pyproj
import rasterio
import shapely
from rasterio import features
from rasterio.transform import from_bounds
from scipy.ndimage import distance_transform_edt

warnings.filterwarnings('ignore')

WIDE, TALL, FINE = 4096, 2048, 3
BLANK = 255  # 「写真がない・粗い」として、元の図で空けてある所

UNITS = {
    # 月は、元の画像の番号の順
    'moon': 'Cc Ccc Csc Ec Ecc EIp Em Esc Ib Ibm Ic Ic1 Ic2 Icc Icf Id Ig Iia Iiap Iic Iif Im1 Im2 Imd INp INt '
            'Iohi Ioho Iohs Iom Iork Iorm Ip Isc It Itd Nb Nbl Nbm Nbsc Nc Nnj Np Nt Ntp pNb pNbm pNc pNt',
    'mars': 'mAl lHl AHi lApc lApd Apu Ap Hp Hpu Hpe eAb lHb eHb HNb lAv lAvf Av AHv lHv lHvf eHv lNv Ave Hve Nve '
            'lAa Aa ANa AHtu Htu lHt eHt Ht Hto HNt HNhu Nhu eHh lNh mNh eNh Nhe mNhm eNhm',
    'io': 'Pby Pbw Prb Pl Fd Fb Fu PFd PFb PFu Tb Ml Mm Mu',
    'europa': 'pr b chl chm chh chM c ce cpre cpr',
    'ganymede': 'dc dl d r lg1 lg2 lg3 ls1 ls2 ls3 li1 li2 li3 l p pi br bs bi c1 c2 c3 cu',
    'mercury': 'pi psi pc ps pvs pl h ph pu ptu hl tr m d cfp cm cn co com cvl cvs brl trl drl rrl '
               'c1 c2 c3 c4 c5 cr2 cr3 cr4 cr5 cu cg cs',
}

# 水星は、図幅ごとに記号の書き方が違うので、そろえた名前から決める。名前が紛らわしい所だけは、元の記号を使う。
# クレーターの段階(c1〜c5)が分かる底と中央の山はその段階へ、二次クレーターは放出物(cr2〜cr5)へまとめる
MERCURY = [
    (r'^Intercrater plains', 'pi'), (r'^Intermediate plains', 'psi'), (r'^Cratered plains', 'pc'), (r'^Smooth plains', 'ps'),
    (r'^Very smooth plains', 'pvs'), (r'^Lineated plains', 'pl'), (r'^Relatively dark plains', 'h'), (r'^Hummocky plains', 'ph'),
    (r'^Plains material, undivided', 'pu'), (r'^Plains and terra', 'ptu'), (r'^Hilly and lineated', 'hl'), (r'^Rough terra', 'tr'),
    (r'^Massif', 'm'), (r'^Dark material', 'd'), (r'^Caloris floor', 'cfp'), (r'^Caloris Montes', 'cm'), (r'^Nervo', 'cn'),
    (r'^Caloris group, Van Eyck', 'cvs'), (r'^Beethoven', 'brl'), (r'^Tolstoj', 'trl'), (r'^Dostoevskij', 'drl'), (r'Raphael', 'rrl'),
    (r'^Material of degraded', 'c1'), (r'^Material of subdued', 'c2'), (r'^Material of modified', 'c3'),
    (r'^Material of fresh', 'c4'), (r'^Material of very fresh', 'c5'), (r'^Material of ghost', 'cg'), (r'^Crater material, no age', 'cu'),
    (r'^(?:Floor|Central peaks|Crater peak).* (c[1-5]) ', r'\1'), (r'[Pp]eak', 'cu'),
    (r'^Radial-ejecta.* c([2-5])', r'cr\1'), (r'^Secondary c([2-5])', r'cr\1'), (r'[Ss]econdary', 'cs'),
]


def whole(part):
    """3×3の点から、いちばん多い番号を選ぶ。同じ数なら、まん中に近い点のほう"""
    spots = [part[y::FINE, x::FINE] for y, x in ((1, 1), (0, 1), (1, 0), (1, 2), (2, 1), (0, 0), (0, 2), (2, 0), (2, 2))]
    best, most = spots[0].copy(), np.zeros(spots[0].shape, 'u1')
    for one in spots:
        count = sum((one == other).astype('u1') for other in spots)
        more = (count > most) & (one > 0)
        best[more], most[more] = one[more], count[more]
    return best


def fill(grid, far=None):
    """番号のない升を、いちばん近い単元で埋める(東西はつながっている)。far があれば、そこまでの升だけ"""
    side = 64
    wide = np.concatenate([grid[:, -side:], grid, grid[:, :side]], 1)
    away, (y, x) = distance_transform_edt(wide == 0, return_indices=True)
    out = wide[y, x]
    if far is not None:
        out[away > far] = 0
    return out[:, side:-side]


def mend(wkb):
    """点が3つに満たない輪を除いて、多角形を作り直す(ガニメデの図に、1つだけ壊れた多角形がある)"""
    at = 0

    def take(n):
        nonlocal at
        at += n
        return wkb[at - n:at]

    def number():
        return struct.unpack('<I', take(4))[0]

    def polygon():
        rings = [np.frombuffer(take(8 * size * n), '<f8').reshape(n, size)[:, :2] for n in (number() for _ in range(number()))]
        good = [ring for ring in rings if len(ring) >= 4]
        return shapely.Polygon(good[0], good[1:]) if good else shapely.Polygon()

    def head():
        assert take(1) == b'\x01'
        return number()
    kind = head()
    size = 2 + (kind // 1000 in (1, 3) or bool(kind & 0x80000000))
    if kind % 1000 == 3:
        return polygon()
    parts = []
    for _ in range(number()):
        head()
        parts.append(polygon())
    return shapely.MultiPolygon(parts)


def shapes(path, layer, field):
    """多角形と、その単元の記号。大きい順(小さい物を、あとから上に描く)"""
    _, _, wkb, (unit,) = pyogrio.raw.read(path, layer=layer, columns=[field])
    made = [one if one is not None else mend(raw) for one, raw in zip(shapely.from_wkb(wkb, on_invalid='ignore'), wkb)]
    order = np.argsort([-one.area for one in made], kind='stable')
    return [(made[i], str(unit[i])) for i in order]


def paint(listed, names, blank=None):
    """経緯度の多角形を、細かい升目に描く。知らない記号があれば止める"""
    number = {name: i + 1 for i, name in enumerate(names)} | {blank: BLANK}
    jobs = ((shape, number[unit]) for shape, unit in listed)
    return features.rasterize(jobs, out_shape=(TALL * FINE, WIDE * FINE), fill=0, dtype='uint8',
                              transform=from_bounds(-180, -90, 180, 90, WIDE * FINE, TALL * FINE))


def centres(n, low, high):
    return low + (np.arange(n) + 0.5) * (high - low) / n


def moon(folder, names):
    with rasterio.open(next(Path(folder).rglob('*64ppd.tif'))) as source:
        data = source.read(1)
    tall, wide = data.shape
    assert wide == 2 * tall
    y = (centres(TALL * FINE, 0, tall)).astype(int)
    x = (centres(WIDE * FINE, 0, wide)).astype(int)
    fine = data[np.ix_(y, x)]
    return np.where(fine > 0, fine, 0).astype('u1')


def mars(folder, names):
    return paint(shapes(next(Path(folder).rglob('SIM3292_Global_Geology.shp')), None, 'Unit'), names)


def io(folder, names):
    return paint(shapes(glob.glob(f'{folder}/**/*.gdb', recursive=True)[0], 'Io_GeoUnits', 'Unit'), names, 'NoData')


def europa(folder, names):
    return paint(shapes(next(Path(folder).rglob('GeoUnits_FINAL.shp')), None, 'Geounits'), names, 'nd')


def ganymede(folder, names):
    return paint(shapes(glob.glob(f'{folder}/**/*.gdb', recursive=True)[0], 'GeologyUnits', 'Unit'), names)


def mercury(folder, names, step=1250.0):
    """9枚の図幅。それぞれの図法のまま升目に描いてから、経緯度の升で拾う"""
    path = glob.glob(f'{folder}/**/*.gdb', recursive=True)[0]
    lat, lon = -centres(TALL * FINE, -90, 90), centres(WIDE * FINE, -180, 180)
    out = np.zeros((len(lat), len(lon)), 'u1')
    for layer in sorted(name for name, _ in pyogrio.list_layers(path) if 'PAEK' in name):
        info = pyogrio.read_info(path, layer=layer)
        mark = next(name for name in ('UNIT', 'UNAME') if name in info['fields'])
        meta, _, wkb, data = pyogrio.raw.read(path, layer=layer, columns=['UnitName', 'UNAME', mark])
        data = dict(zip(meta['fields'], data))
        jobs = []
        for raw, name, *marks in zip(wkb, data['UnitName'], data['UNAME'] if 'UNAME' in data else data[mark], data[mark]):
            if name is None:
                continue
            odd = [one for one in marks if one in ('com', 'cvl', 'co')]
            unit = odd[0] if odd else next(found.expand(unit) for found, unit in ((re.search(pattern, name), unit) for pattern, unit in MERCURY) if found)
            jobs.append((shapely.from_wkb(raw), names.index(unit) + 1))
        jobs.sort(key=lambda job: -job[0].area)
        west, south, east, north = info['total_bounds']
        size = int(np.ceil((north - south) / step)), int(np.ceil((east - west) / step))
        sheet = features.rasterize(jobs, out_shape=size, fill=0, dtype='uint8',
                                   transform=from_bounds(west, south, west + size[1] * step, north, *size[::-1]))
        crs = pyproj.CRS.from_wkt(info['crs'])
        to = pyproj.Transformer.from_crs(crs.geodetic_crs, crs, always_xy=True)
        found = 0
        for i in range(0, len(lat), 256):  # 図法の計算は、少しずつ行う
            x, y = to.transform(*np.broadcast_arrays(lon[None, :], lat[i:i + 256, None]))
            column, row = np.floor((x - west) / step), np.floor((south + size[0] * step - y) / step)
            inside = np.isfinite(x) & np.isfinite(y) & (column >= 0) & (column < size[1]) & (row >= 0) & (row < size[0])
            got = np.zeros(inside.shape, 'u1')
            got[inside] = sheet[row[inside].astype(int), column[inside].astype(int)]
            part = out[i:i + 256]
            part[part == 0] = got[part == 0]
            found += int((got > 0).sum())
        print(f'  {layer}: {len(jobs)}個 {crs.to_dict().get("proj")} 升の{100 * found / out.size:.1f}%')
    return out


def shares(grid, names):
    """それぞれの単元が、球の表面に占める割合(%)"""
    weight = np.cos(np.radians(centres(TALL, 90, -90)))
    rows = np.stack([np.bincount(row, minlength=len(names) + 1) for row in grid]) / WIDE
    return 100 * (rows * weight[:, None]).sum(0) / weight.sum()


if __name__ == '__main__':
    source, folder, *wanted = sys.argv[1:]
    for body in wanted or UNITS:
        names = UNITS[body].split()
        grid = whole(globals()[body](f'{source}/{body}', names))
        gap = float((grid == 0).mean())
        grid = fill(grid, 3 if body == 'mercury' else None)
        grid[grid == BLANK] = 0
        packer = zlib.compressobj(9, zlib.DEFLATED, -15)
        data = packer.compress(grid.tobytes()) + packer.flush()
        Path(folder, f'{body}-geology.bin').write_bytes(data)
        part = shares(grid, names)
        print(f'{body}: {len(data)}バイト、{len(names)}単元、埋める前に番号のなかった升 {100 * gap:.2f}%、地質図のない所 {part[0]:.1f}%')
        print('  ' + ' '.join(f'{name}:{value:.2f}' for name, value in zip(names, part[1:])))
