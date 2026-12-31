"""火星の、反射の割合(TES)と色の関係を、ハッブル宇宙望遠鏡の画像から求める。rocks.py の mars() に書いた係数の根拠

  python hubble_mars.py

2024年12月28〜30日の画像(計画 17879)を、3つの波長で地図にし、TES の反射の割合 A の地図と比べる。
砂の多い明るい所(A が0.315以上)は、この時期の雲と区別できないので除く
"""
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

import eye
import hubble
from rocks import load

WIDE, TALL = 1440, 720


def main():
    albedo = Image.fromarray(load('mars-albedo')[0][..., 0].astype(np.float32)).resize((WIDE, TALL), Image.BOX)
    albedo = np.asarray(albedo)
    lat = 90 - (np.arange(TALL) + 0.5) * 180 / TALL
    shots = hubble.exposures('ifik', 'MARS-OPPOSITION-2025')
    for band in ('F410M', 'F502N', 'F673N'):
        picked = [shot for shot in shots if shot['filter'] == band]
        read = lambda key: picked[0]['first'].get(key) or picked[0]['second'][key]
        light = eye.sunlight(read('PHOTPLAM') / 10, read('PHOTBW') / 10 * 2.355)
        with ThreadPoolExecutor(4) as pool:
            loaded = list(pool.map(lambda info: hubble.Shot(info, 'mars', light, 0.5).locate(), picked))
        seen, *_ = hubble.assemble(loaded, WIDE, TALL, 0.3)
        use = (np.abs(lat)[:, None] < 40) & np.isfinite(seen) & (albedo < 0.315)
        slope, base = np.polyfit(albedo[use], seen[use], 1)
        print(f'{band} {len(picked)}枚 明るさ = {base:.3f} + {slope:.3f} A 相関{np.corrcoef(albedo[use], seen[use])[0, 1]:.2f}', flush=True)


if __name__ == '__main__':
    main()
