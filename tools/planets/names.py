"""国際天文学連合(IAU)が決めた地名を、アプリ用に小さくまとめる。

  python names.py <出力先>

元は USGS の Gazetteer of Planetary Nomenclature(asc-planetarynames-data)。
月の「クレーターの名前+英字」の衛星クレーターと、宇宙飛行士の付けた小さな地名は除く。
1件は [名前, 緯度, 東経, 大きさkm, 種類の記号, 日本語の名前(あれば)]。大きい順。緯度は中心から測った角度
"""
import io
import json
import struct
import sys
import zipfile

from remote import fetch

SOURCE = 'https://asc-planetarynames-data.s3.us-west-2.amazonaws.com/{}_nomenclature_center_pts.zip'

# よく使われる日本語の名前
JAPANESE = {
    'moon': '''Mare Tranquillitatis=静かの海 Mare Imbrium=雨の海 Mare Serenitatis=晴れの海 Mare Crisium=危難の海 Mare Fecunditatis=豊かの海
Mare Nectaris=神酒の海 Mare Nubium=雲の海 Mare Humorum=湿りの海 Mare Frigoris=氷の海 Oceanus Procellarum=嵐の大洋 Mare Vaporum=蒸気の海
Mare Cognitum=既知の海 Mare Orientale=東の海 Mare Moscoviense=モスクワの海 Mare Ingenii=賢者の海 Mare Australe=南の海 Mare Humboldtianum=フンボルト海
Mare Marginis=縁の海 Mare Smythii=スミス海 Mare Undarum=波の海 Mare Spumans=泡の海 Mare Anguis=蛇の海 Mare Insularum=島の海 Sinus Iridum=虹の入江
Sinus Medii=中央の入江 Sinus Aestuum=熱の入江 Sinus Roris=露の入江 Lacus Somniorum=夢の湖 Lacus Mortis=死の湖 Montes Apenninus=アペニン山脈
Montes Alpes=アルプス山脈 Montes Caucasus=コーカサス山脈 Montes Carpatus=カルパチア山脈 Montes Jura=ジュラ山脈 Montes Cordillera=コルディレラ山脈
Montes Rook=ルック山脈 Vallis Alpes=アルプス谷 Rupes Recta=直線の壁 Tycho=ティコ Copernicus=コペルニクス Kepler=ケプラー Aristarchus=アリスタルコス
Plato=プラトン Clavius=クラビウス Ptolemaeus=プトレマイオス Grimaldi=グリマルディ Gassendi=ガッサンディ Langrenus=ラングレヌス Petavius=ペタビウス
Theophilus=テオフィルス Archimedes=アルキメデス Eratosthenes=エラトステネス Tsiolkovskiy=ツィオルコフスキー Aitken=エイトケン Apollo=アポロ
Hertzsprung=ヘルツシュプルング Korolev=コロリョフ Shackleton=シャクルトン Statio Tranquillitatis=静かの基地''',
    'mars': '''Olympus Mons=オリンポス山 Ascraeus Mons=アスクレウス山 Pavonis Mons=パボニス山 Arsia Mons=アルシア山 Alba Mons=アルバ山 Elysium Mons=エリシウム山
Valles Marineris=マリネリス峡谷 Hellas Planitia=ヘラス平原 Argyre Planitia=アルギル平原 Isidis Planitia=イシディス平原 Utopia Planitia=ユートピア平原
Acidalia Planitia=アキダリア平原 Chryse Planitia=クリュセ平原 Amazonis Planitia=アマゾニス平原 Arcadia Planitia=アルカディア平原
Elysium Planitia=エリシウム平原 Meridiani Planum=メリディアニ高原 Syrtis Major Planum=大シルチス高原 Arabia Terra=アラビア大陸 Noachis Terra=ノアキス大陸
Terra Cimmeria=キンメリア大陸 Terra Sirenum=シレーン大陸 Noctis Labyrinthus=夜の迷宮 Planum Boreum=北極高原 Planum Australe=南極高原
Vastitas Borealis=北の大平原 Gale=ゲール Jezero=ジェゼロ Gusev=グセフ Kasei Valles=カセイ谷 Ares Vallis=アレス谷''',
    'venus': '''Ishtar Terra=イシュタル大陸 Aphrodite Terra=アフロディーテ大陸 Lada Terra=ラダ大陸 Maxwell Montes=マクスウェル山脈 Maat Mons=マアト山
Beta Regio=ベータ地域 Alpha Regio=アルファ地域 Atla Regio=アトラ地域 Lakshmi Planum=ラクシュミ高原 Baltis Vallis=バルティス谷 Sapas Mons=サパス山
Cleopatra=クレオパトラ Mead=ミード''',
    'mercury': '''Caloris Planitia=カロリス平原 Borealis Planitia=北の平原 Rembrandt=レンブラント Beethoven=ベートーベン Tolstoj=トルストイ Raphael=ラファエロ
Homer=ホメロス Hokusai=北斎 Kuiper=カイパー Debussy=ドビュッシー Discovery Rupes=ディスカバリー断崖 Bashō=芭蕉 Murasaki=紫式部''',
}


def table(blob):
    count, start, size = struct.unpack('<IHH', blob[4:12])
    fields, at = [], 32
    while blob[at] != 0x0D:
        fields.append((blob[at:at + 11].split(b'\0')[0].decode(), blob[at + 16]))
        at += 32
    for i in range(count):
        row, at, out = blob[start + i * size:start + (i + 1) * size], 1, {}
        for name, wide in fields:
            out[name] = row[at:at + wide].decode('utf8', 'replace').strip()
            at += wide
        yield out


def main(folder):
    for body, words in JAPANESE.items():
        known = {}
        for part in words.replace('\n', ' ').split('='):
            known[len(known)] = part
        # "名前=訳 名前=訳" の並びを、訳のあとの空白で区切る
        parts, pairs, key = list(known.values()), {}, None
        for i, part in enumerate(parts):
            if i:
                value, _, rest = part.partition(' ')
                pairs[key] = value
                key = rest
            else:
                key = part
        archive = zipfile.ZipFile(io.BytesIO(fetch(SOURCE.format(body.upper()))))
        rows = []
        for row in table(archive.read(next(name for name in archive.namelist() if name.endswith('.dbf')))):
            if row['code'] == 'SF' or row['type'].startswith(('Satellite', 'Astronaut')):
                continue
            lon = (float(row['center_lon']) + 180) % 360 - 180
            size = float(row['diameter'] or 0)
            item = [row['name'], round(float(row['center_lat']), 2), round(lon, 2), round(size, 1 if size < 100 else 0), row['code']]
            if row['name'] in pairs:
                item.append(pairs.pop(row['name']))
            rows.append(item)
        rows.sort(key=lambda item: -item[3])
        assert not pairs, pairs
        with open(f'{folder}/{body}-names.json', 'w') as out:
            json.dump(rows, out, ensure_ascii=False, separators=(',', ':'))
        print(body, len(rows), '訳', sum(len(item) > 5 for item in rows), sorted({item[4] for item in rows}))


if __name__ == '__main__':
    main(sys.argv[1])
