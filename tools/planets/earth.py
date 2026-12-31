"""地球の標高と海の深さの升目を作る。惑星どうしを同じ見方で比べるために使う。

  python earth.py <出力先>

元は Terrain Tiles(陸は SRTM・GMTED2010 など、海は ETOPO1)。形式は rocks.heights と同じ
"""
import io
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates

import rocks
from remote import fetch

TILE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{}/{}/{}.png'
ZOOM = 4


def main(folder):
    count = 2 ** ZOOM

    def tile(at):
        rgb = np.asarray(Image.open(io.BytesIO(fetch(TILE.format(ZOOM, *at)))).convert('RGB')).astype(np.float32)
        return at, rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
    whole = np.zeros((256 * count, 256 * count), np.float32)
    with ThreadPoolExecutor(16) as pool:
        for (x, y), part in pool.map(tile, [(x, y) for x in range(count) for y in range(count)]):
            whole[y * 256:y * 256 + 256, x * 256:x * 256 + 256] = part
    # メルカトル図法から、緯度と経度の升目へ。図の外(北緯・南緯85度より極側)は、端の値を使う
    lat = np.radians(np.clip(rocks.LAT, -85.05, 85.05))
    row = (1 - np.arcsinh(np.tan(lat)) / np.pi) / 2 * whole.shape[0] - 0.5
    column = (np.arange(rocks.WIDE) + 0.5) / rocks.WIDE * whole.shape[1] - 0.5
    height = map_coordinates(whole, np.meshgrid(row, column, indexing='ij'), order=1, mode='nearest')
    print('標高(m)', height.min(), np.median(height), height.max(), '海の割合', round(rocks.mean((height < 0).astype(np.float32)), 3))
    rocks.heights(folder, 'earth', height)


if __name__ == '__main__':
    main(sys.argv[1])
