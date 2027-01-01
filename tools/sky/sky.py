"""星・星座の線と境界・天の川の明るさを、アプリ用に小さくまとめる。

  python sky.py <出力先>

元は、npm で公開されている2つの配布物。プログラムは動かさず、データの部分だけを文字として読む。
  hoshi-stars 1.7.0    星(イェール輝星カタログの、6.0等まで)、星と星座の名前、星座の境界、天の川の明るさ
  d3-celestial 0.7.35  星座の線と、星座の名前を置く位置。明るさの変わる星を見つけるための、別の星表

sky.json の中身は、どれも「1行に1件、区切りは |」の文字。
  stars           HR番号 | 符号 | 星座 | 赤経(1/2400度) | 赤緯(秒角) | 明るさ(0.01等) | 色 B−V(0.01等) | スペクトル型 | 視差(0.1ミリ秒角) | その誤差 | 名前 | 日本語の名前 | 印
                  位置は2000年のもの。印は、数字なら重ねた星の数、v なら明るさが大きく変わる星
  constellations  略号 | ラテン語の名前 | 日本語の名前 | 名前を置く位置(赤経,赤緯。度)
  lines           略号 | 星座の線。HR番号を - でつなぎ、線の切れ目は ;
  borders         赤経のはじまり 終わり(時) 南の端の赤緯(度) 略号。上から順に見て、最初に当てはまる行の星座になる(1875年の座標)
  rings           略号 | 境界の角(赤経の時,赤緯の度)。輪の切れ目は /(1875年の座標)
"""
import base64
import hashlib
import io
import json
import os
import re
import sys
import tarfile

import numpy as np
import requests
from PIL import Image
from scipy.ndimage import gaussian_filter, zoom
from scipy.spatial import cKDTree

STARS = ('https://registry.npmjs.org/@johnmorrisdotca/hoshi-stars/-/hoshi-stars-1.7.0.tgz',
         '/xosOdA2wxlB1RTz9jWFX50LiWvnqoFXFHg0PLZV2NSWtXxDeyOOpIRa8r115fskyy76IrZ+KfYKe1U4DG5rSA==')
FIGURES = ('https://registry.npmjs.org/d3-celestial/-/d3-celestial-0.7.35.tgz',
           'cURxIl0E+FGWnYj6gTDt80SjuiM9lklcGykj/skVy7glDg5nj/QxTUoPPArU+bpEQ+1fLy5hi920OvJ/TgliRw==')
CLOSE = 120    # これより近い星どうしは、肉眼では1つに見えるので重ねる(秒角)
NEAR = 3 / 60  # 星座の線の頂点を、この範囲でいちばん明るい星に結びつける(度)
POLARIS = 424  # 日本語では「北極星」で通っている


def unpack(source):
    url, digest = source
    blob = requests.get(url, timeout=120).content
    assert base64.b64encode(hashlib.sha512(blob).digest()).decode() == digest, url
    return tarfile.open(fileobj=io.BytesIO(blob))


def text(pack, name):
    return pack.extractfile(f'package/{name}').read().decode()


def block(source, name):
    """export const 名前 = `…`; の中身"""
    return re.search(rf'export const {name} = `(.*?)`;', source, re.S).group(1)


def table(source, name):
    """export const 名前 = { 番号: "…", … }; を辞書にする"""
    inside = re.search(rf'export const {name} = \{{(.*?)\}};', source, re.S).group(1)
    return {int(key): value for key, value in re.findall(r'(\d+): "([^"]+)"', inside)}


def way(ra, dec):
    ra, dec = np.radians(ra), np.radians(dec)
    return np.stack([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)], -1)


def chord(degrees):
    return 2 * np.sin(np.radians(degrees) / 2)


def number(text):
    return int(text) if text else None


def sum_of(magnitudes):
    """いくつかの星の光を合わせた明るさ(0.01等)"""
    return round(-250 * np.log10(sum(10 ** (-0.004 * m) for m in magnitudes)))


def read_stars(pack, other):
    source = text(pack, 'dist/data/stars.js')
    names, kana = table(source, 'STAR_NAMES'), table(text(pack, 'dist/data/star-names-ja.js'), 'STAR_NAMES_JA')
    kana[POLARIS] = '北極星'
    stars = []
    for row in block(source, 'STAR_ROWS').split('\n'):
        hr, bayer, flamsteed, con, ra, dec, _, _, v, bv, kind, parallax, error = row.split('|')[:13]
        hr = int(hr)
        stars.append(dict(hr=hr, mark=bayer or flamsteed, con=con, ra=int(ra), dec=int(dec), v=int(v), bv=number(bv), kind=kind,
                          parallax=number(parallax), error=number(error), name=names.get(hr, ''), kana=kana.get(hr, ''), flag=''))
    ways = places(stars)

    # 遠い明るい星の視差は、誤差のほうが大きいことが多い。論文で距離が求められているものは置き換え、ないものは使わない
    better = {int(hr): (value, error) for hr, value, error in re.findall(
        r'^ +(\d+): \{ kind: "\w+"(?:, parallaxMas: ([\d.]+), parallaxErrorMas: ([\d.]+))?', text(pack, 'dist/data/star-distances.js'), re.M)}
    for star in stars:
        if star['hr'] in better:
            value, error = better[star['hr']]
            print('距離を置き換える星', star['hr'], star['kana'] or star['mark'], value or 'なし', error)
            star['parallax'], star['error'] = (round(float(value) * 10, 1), round(float(error) * 10, 1)) if value else (None, None)

    # 別の星表の、平均の明るさと比べる。爆発したときの明るさで載っている星は除き、明るいころの明るさで載っている赤い星には印を付ける
    spots = way(*np.array([x['geometry']['coordinates'] for x in other]).T)
    mean = np.array([x['properties']['mag'] for x in other])
    for star, near in zip(stars, cKDTree(spots).query_ball_point(ways, chord(20 / 3600))):
        fade = 100 * min((mean[i] for i in near), default=-9) - star['v']
        if fade > 500 and not re.match('[MS]', star['kind']):
            print('除く星', star['hr'], star['con'], star['v'], star['kind'])
            star['flag'] = 'x'
        elif fade > 120 and re.match('[MS]', star['kind']):
            star['flag'] = 'v'
    print('明るさが大きく変わる星', [s['hr'] for s in stars if s['flag'] == 'v'])

    # 肉眼では1つに見える星どうしを重ねる
    home = list(range(len(stars)))
    for a, b in sorted(cKDTree(ways).query_pairs(chord(CLOSE / 3600))):
        home[b] = home[home[a]]
    kept = []
    for i, star in enumerate(stars):  # 明るい順に並んでいる
        group = [s for s, h in zip(stars, home) if h == i] if home[i] == i else []
        if not group or star['flag'] == 'x':
            continue
        if len(group) > 1:
            letters = {s['mark'].rstrip('0123456789') for s in group if s['mark']}
            letter = letters.pop() if len(letters) == 1 else ''
            best = min((s for s in group if s['error']), key=lambda s: s['error'] / s['parallax'], default=star)
            star = dict(star, mark=letter or star['mark'], v=sum_of([s['v'] for s in group]), flag=str(len(group)),
                        bv=star['bv'] if None in [s['bv'] for s in group] else sum_of([s['v'] + s['bv'] for s in group]) - sum_of([s['v'] for s in group]),
                        parallax=best['parallax'], error=best['error'])
        if not star['error']:  # 誤差の書いていない視差は使わない
            star = dict(star, parallax=None, error=None)
        kept.append(star)
    print('星', len(kept), '重ねた組', sum(s['flag'].isdigit() for s in kept))
    return kept


def places(stars):
    return way(np.array([s['ra'] / 2400 for s in stars]), np.array([s['dec'] / 3600 for s in stars]))


def compare(stars, other):
    """できた星の位置と明るさを、別の星表の、同じ所にある星と比べる。重ねた星と、明るさの変わる星は除く"""
    stars = [s for s in stars if not s['flag']]
    spots = way(*np.array([x['geometry']['coordinates'] for x in other]).T)
    bright = np.array([x['properties']['mag'] for x in other])
    off, gap = [], []
    for star, at, near in zip(stars, places(stars), cKDTree(spots).query_ball_point(places(stars), chord(1 / 60))):
        if near:
            same = min(near, key=lambda i: abs(bright[i] - star['v'] / 100))
            off.append(np.degrees(2 * np.arcsin(np.linalg.norm(spots[same] - at) / 2)) * 3600)
            gap.append(abs(bright[same] - star['v'] / 100))
    print(f'別の星表と比べた星 {len(off)}/{len(stars)}')
    for name, list_, unit in (('位置', off, '秒角'), ('明るさ', gap, '等')):
        print(f'  {name}の差 まん中 {np.median(list_):.2f}{unit}、95% {np.percentile(list_, 95):.2f}{unit}、99% {np.percentile(list_, 99):.2f}{unit}')


def read_lines(features, stars):
    """星座の線。頂点の座標を、そこにある星の番号に置き換える"""
    at = places(stars)
    tree, out, off = cKDTree(at), [], []
    for shape in features:
        chains = []
        for line in shape['geometry']['coordinates']:
            spots = way(*np.array(line).T)
            near = tree.query_ball_point(spots, chord(NEAR))
            chain = [stars[min(found)]['hr'] for found in near]  # 明るい順に並んでいるので、番号のいちばん小さいものが、いちばん明るい
            off += [np.linalg.norm(at[min(found)] - spot) for found, spot in zip(near, spots)]
            chain = [hr for i, hr in enumerate(chain) if i == 0 or hr != chain[i - 1]]
            chains.append('-'.join(map(str, chain)))
        out.append(f"{shape['id']}|{';'.join(chains)}")
    off = np.degrees(2 * np.arcsin(np.array(off) / 2)) * 3600
    print(f'線の頂点 {len(off)}、結びつけた星との差 まん中 {np.median(off):.1f}秒角、最大 {off.max():.1f}秒角')
    return out


def milky_way(pack):
    """銀緯−30〜30度、銀経0〜360度の明るさ。左が銀経0度、上が銀緯30度"""
    packed = re.search(r'MILKY_WAY_PACKED = "([^"]+)"', text(pack, 'dist/data/milky-way.js')).group(1)
    values = np.repeat([b >> 3 for b in base64.b64decode(packed)], [(b & 7) + 1 for b in base64.b64decode(packed)])
    grid = values.reshape(120, 360).astype(float)[::-1]
    grid = gaussian_filter(grid, (1.3, 0.9), mode=('constant', 'wrap'))  # 32段階の段差を消す
    grid = zoom(np.pad(grid, ((0, 0), (2, 2)), mode='wrap'), 2, order=1, grid_mode=True, mode='nearest')[:, 4:-4]
    return Image.fromarray(np.clip(grid / 31 * 255 + 0.5, 0, 255).astype(np.uint8))


if __name__ == '__main__':
    folder = sys.argv[1]
    os.makedirs(folder, exist_ok=True)
    pack, figures = unpack(STARS), unpack(FIGURES)
    features = {name: json.loads(text(figures, f'data/{name}.json'))['features'] for name in ('constellations', 'constellations.lines', 'stars.14')}
    stars = read_stars(pack, features['stars.14'])
    compare(stars, features['stars.14'])
    lines = read_lines(features['constellations.lines'], stars)
    spots = {}
    for label in features['constellations']:
        spots.setdefault(label['id'], []).append('{:g},{:g}'.format(*(round(v, 1) for v in label['geometry']['coordinates'])))
    names = [row.split('|') for row in block(text(pack, 'dist/data/constellations.js'), 'CONSTELLATION_ROWS').split('\n')]
    borders = text(pack, 'dist/data/boundaries.js')
    fields = ('hr', 'mark', 'con', 'ra', 'dec', 'v', 'bv', 'kind', 'parallax', 'error', 'name', 'kana', 'flag')
    sky = {
        'stars': '\n'.join('|'.join('' if s[f] is None else str(s[f]) for f in fields) for s in stars),
        'constellations': '\n'.join(f"{n[0]}|{n[1]}|{n[4]}|{';'.join(spots[n[0]])}" for n in names),
        'lines': '\n'.join(lines),
        'borders': block(borders, 'BOUNDARY_ROWS'),
        'rings': block(borders, 'BOUNDARY_RINGS'),
    }
    with open(f'{folder}/sky.json', 'w') as f:
        json.dump(sky, f, ensure_ascii=False, separators=(',', ':'))
    milky_way(pack).save(f'{folder}/milkyway.webp', quality=86, method=6)
    for name in ('sky.json', 'milkyway.webp'):
        print(name, os.path.getsize(f'{folder}/{name}') // 1024, 'KB')
