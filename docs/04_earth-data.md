# 地球のデータ — 出典と作り方

- 版数: 1.0
- 作成日: 2026-12-30 / 最終更新: 2026-12-30
- 関連文書: [02_requirements.md(要件定義書)](./02_requirements.md) の FR-28・NFR-21

地球の見た目は、公開されている観測データから作っている。本書には、使ったデータと利用条件、加工のしかた、実際と違う点を記録する。
データは `tools/earth/` のスクリプトで加工し、`public/earth/` に置く。アプリの実行中に、外部の地図サービスへは問い合わせない(NFR-22)。

---

## 1. 宇宙から見た地球

| 画像 | 元のデータ | 利用条件 |
|---|---|---|
| `day.webp`(昼の地表、4096×2048) | NASA Earth Observatory [Blue Marble: Next Generation](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/)。2004年の、雲のない地表の合成画像 | NASA の画像。「NASA Earth Observatory」と表示する |
| `night.webp`(夜の街の光) | NASA Earth Observatory の Night Lights 2012(Black Marble) | 同上 |
| `cloud.webp`・`cloud-small.webp`(雲) | NOAA [GMGSI](https://registry.opendata.aws/noaa-gmgsi/)。各国の静止気象衛星の画像を1枚にまとめた、赤外線の全球画像。2026年10月3日 03時(世界時。日本では正午)のもの | 自由に使える。加工したものを、元のままのデータのように見せてはならない |

加工の内容:

- **昼の地表**: 深い海の底の起伏は、宇宙からは見えないので、うっすら分かる程度まで弱めた。元の画像で南極の沖に抜けていた四角い範囲は、深さが同じ海の色で埋めた。
- **雲**: 赤外線の画像では、冷たい所ほど白く写る。前後24日の、3日おきの同じ時刻の画像から雲のない日の明るさを求め、それより冷たい所を雲とした。静止衛星からは両極が見えないので、緯度66度前後より極に近い所には、ほかの海の雲を写してある。そこは実際の雲ではない。
- **表示**: 日の当たり方、海の照り返し、空気の青みは、アプリの中で計算している。空気の層は、見やすいよう実際の約3倍の厚さで描く。雲の動きは、実際より速い。

最初に表示したとき、日本が昼になる向きにしてある。

## 2. 作り直すには

Python 3 と、numpy・scipy・h5py・Pillow を使う。取り寄せたファイルは、環境変数 `EARTH_CACHE` の場所に貯めて使い回す。

NASA の2枚の画像は、同じものを含む配布パッケージ(PyPI の `basemap-data` と、npm の `@nasaworldwind/worldwind`)から取り出し、その場所を渡す。

```bash
python tools/earth/globe.py bmng.jpg dnb_land_ocean_ice_2012.png
```
