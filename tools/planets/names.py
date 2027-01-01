"""国際天文学連合(IAU)が決めた地名を、アプリ用に小さくまとめる。

  python names.py <出力先> [moon io …]

元は USGS の Gazetteer of Planetary Nomenclature(asc-planetarynames-data)。
月の「クレーターの名前+英字」の衛星クレーターは除く。
1件は [名前, 緯度, 東経, 大きさkm, 種類の記号, 日本語の名前, 範囲]。大きい順。緯度は中心から測った角度。日本語の名前がなければ null。
大きさの値が登録されていないものは 0。
範囲は [南, 北, 西, 東] の緯度と経度で、円ではない地形にだけ付ける
"""
import io
import json
import math
import struct
import sys
import zipfile

from remote import fetch

SOURCE = 'https://asc-planetarynames-data.s3.us-west-2.amazonaws.com/{}_nomenclature_center_pts.zip'

# よく使われる日本語の名前。惑星の衛星では、広く知られた地形と日本にちなむ名前だけを、片仮名と種類の訳にした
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
Hertzsprung=ヘルツシュプルング Korolev=コロリョフ Shackleton=シャクルトン Shoemaker=シューメーカー Statio Tranquillitatis=静かの基地
Taurus-Littrow Valley=タウルス・リットロウ谷 Rima Hadley=ハドレー谷 Mons Hadley=ハドレー山''',
    'mars': '''Olympus Mons=オリンポス山 Ascraeus Mons=アスクレウス山 Pavonis Mons=パボニス山 Arsia Mons=アルシア山 Alba Mons=アルバ山 Elysium Mons=エリシウム山
Valles Marineris=マリネリス峡谷 Hellas Planitia=ヘラス平原 Argyre Planitia=アルギル平原 Isidis Planitia=イシディス平原 Utopia Planitia=ユートピア平原
Acidalia Planitia=アキダリア平原 Chryse Planitia=クリュセ平原 Amazonis Planitia=アマゾニス平原 Arcadia Planitia=アルカディア平原
Elysium Planitia=エリシウム平原 Meridiani Planum=メリディアニ高原 Syrtis Major Planum=大シルチス高原 Arabia Terra=アラビア大陸 Noachis Terra=ノアキス大陸
Terra Cimmeria=キンメリア大陸 Terra Sirenum=シレーン大陸 Noctis Labyrinthus=夜の迷宮 Planum Boreum=北極高原 Planum Australe=南極高原
Vastitas Borealis=北の大平原 Gale=ゲール Aeolis Mons=シャープ山 Jezero=ジェゼロ Gusev=グセフ Kasei Valles=カセイ谷 Ares Vallis=アレス谷''',
    'venus': '''Ishtar Terra=イシュタル大陸 Aphrodite Terra=アフロディーテ大陸 Lada Terra=ラダ大陸 Maxwell Montes=マクスウェル山脈 Maat Mons=マアト山
Beta Regio=ベータ地域 Alpha Regio=アルファ地域 Atla Regio=アトラ地域 Lakshmi Planum=ラクシュミ高原 Baltis Vallis=バルティス谷 Sapas Mons=サパス山
Cleopatra=クレオパトラ Mead=ミード''',
    'mercury': '''Caloris Planitia=カロリス平原 Borealis Planitia=北の平原 Rembrandt=レンブラント Beethoven=ベートーベン Tolstoj=トルストイ Raphael=ラファエロ
Homer=ホメロス Hokusai=北斎 Kuiper=カイパー Debussy=ドビュッシー Discovery Rupes=ディスカバリー断崖 Bashō=芭蕉 Murasaki=紫式部''',
    'phobos': '''Stickney=スティックニー Hall=ホール Gulliver=ガリバー Roche=ロシュ Limtoc=リムトック Kepler Dorsum=ケプラー尾根 Laputa Regio=ラピュータ地域
Lagado Planitia=ラガード平原''',
    'deimos': 'Swift=スウィフト Voltaire=ボルテール',
    'io': '''Pele=ペレ Loki=ロキ Loki Patera=ロキ・パテラ Prometheus=プロメテウス Amirani=アミラニ Marduk=マルドゥク Surt=スルト Volund=ボルンド Zamama=ザママ
Tvashtar Paterae=トバシュタル・パテラ Pillan Patera=ピラン・パテラ Boösaule Montes=ボーサウレ山地 Tohil Mons=トヒル山 Haemus Montes=ハイモス山地
Euboea Montes=エウボイア山地 Colchis Regio=コルキス地域 Media Regio=メディア地域 Bosphorus Regio=ボスポラス地域 Masubi=マスビ Kagutsuchi Patera=カグツチ・パテラ
Amaterasu Patera=アマテラス・パテラ Susanoo Patera=スサノオ・パテラ Hiruko Patera=ヒルコ・パテラ Sengen Patera=センゲン・パテラ Fuchi Patera=フチ・パテラ''',
    'europa': '''Conamara Chaos=コナマラ・カオス Pwyll=プイス Tyre=ティルス Callanish=カラニッシュ Thera Macula=テラ黒斑 Thrace Macula=トラキア黒斑
Minos Linea=ミノス線条 Cadmus Linea=カドモス線条 Agenor Linea=アゲノル線条 Rhadamanthys Linea=ラダマンテュス線条 Tara Regio=タラ地域 Powys Regio=ポウィス地域
Dyfed Regio=ダベド地域 Annwn Regio=アンヌン地域 Falga Regio=ファルガ地域''',
    'ganymede': '''Galileo Regio=ガリレオ地域 Marius Regio=マリウス地域 Nicholson Regio=ニコルソン地域 Perrine Regio=ペリン地域 Barnard Regio=バーナード地域
Melotte Regio=メロッテ地域 Uruk Sulcus=ウルク溝 Mysia Sulci=ミュシア溝 Nippur Sulcus=ニップル溝 Arbela Sulcus=アルベラ溝 Memphis Facula=メンフィス白斑 Osiris=オシリス
Tros=トロス Gilgamesh=ギルガメシュ Enki Catena=エンキ・クレーター列''',
    'callisto': '''Valhalla=バルハラ Asgard=アスガルド Adlinda=アドリンダ Utgard=ウトガルド Heimdall=ヘイムダル Lofn=ロブン Doh=ドー
Gipul Catena=ギプル・クレーター列 Gomul Catena=ゴムル・クレーター列''',
    'mimas': '''Herschel=ハーシェル Arthur=アーサー Gwynevere=グィネビア Merlin=マーリン Launcelot=ランスロット Galahad=ガラハッド Morgan=モーガン Uther=ウーサー
Percivale=パーシバル Tristram=トリスタン Iseult=イゾルデ Camelot Chasma=キャメロット谷 Avalon Chasma=アバロン谷 Ossa Chasma=オッサ谷 Pelion Chasma=ペリオン谷''',
    'enceladus': '''Alexandria Sulcus=アレクサンドリア溝 Cairo Sulcus=カイロ溝 Baghdad Sulcus=バグダッド溝 Damascus Sulcus=ダマスカス溝 Samarkand Sulci=サマルカンド溝
Sarandib Planitia=サランディブ平原 Diyar Planitia=ディヤール平原 Labtayt Sulci=ラブタイト溝 Ali Baba=アリババ Aladdin=アラジン Sindbad=シンドバッド Shahrazad=シェヘラザード
Dunyazad=ドニアザード Shahryar=シャフリヤール''',
    'tethys': '''Odysseus=オデュッセウス Ithaca Chasma=イタカ谷 Penelope=ペネロペ Telemachus=テレマコス Polyphemus=ポリュペモス Melanthius=メランティオス Achilles=アキレウス
Circe=キルケ Nausicaa=ナウシカ Poseidon=ポセイドン Ajax=アイアス Nestor=ネストル Scheria Montes=スケリア山地 Ogygia Chasma=オギュギア谷''',
    'dione': '''Aeneas=アイネイアス Dido=ディド Romulus=ロムルス Remus=レムス Evander=エウアンドロス Creusa=クレウサ Turnus=トゥルヌス Padua Chasmata=パドゥア谷
Palatine Chasmata=パラティヌス谷 Eurotas Chasmata=エウロタス谷 Carthage Fossae=カルタゴ溝 Janiculum Dorsa=ヤニクルム尾根''',
    'rhea': '''Tirawa=ティラワ Mamaldi=ママルディ Inktomi=インクトミ Wakonda=ワコンダ Izanagi=イザナギ Izanami=イザナミ Tsuki-Yomi=ツクヨミ Okikurumi=オキクルミ
Onokoro Catenae=オノコロ・クレーター列 Avaiki Chasmata=アバイキ谷 Yamsi Chasmata=ヤムシ谷 Galunlati Chasmata=ガルンラティ谷''',
    'titan': '''Xanadu=ザナドゥ Shangri-La=シャングリラ Adiri=アディリ Belet=ベレト Senkyo=仙境 Dilmun=ディルムン Aztlan=アストラン Fensal=フェンサル Quivira=キビラ Tsegihi=ツェギヒ
Kraken Mare=クラーケン海 Ligeia Mare=リゲイア海 Punga Mare=プンガ海 Ontario Lacus=オンタリオ湖 Jingpo Lacus=鏡泊湖 Towada Lacus=十和田湖 Suwa Lacus=諏訪湖 Shoji Lacus=精進湖
Wakasa Sinus=若狭湾 Maizuru Sinus=舞鶴湾 Onogoro Insula=オノゴロ島 Shikoku Facula=四国白斑 Hotei Regio=布袋地域 Hotei Arcus=布袋弧 Tui Regio=トゥイ地域 Menrva=メンルバ
Selk=セルク Sinlap=シンラップ Ksa=クサ Doom Mons=ドゥーム山 Sotra Patera=ソトラ・パテラ Mithrim Montes=ミスリム山地 Vid Flumina=ビド川 Ganesa Macula=ガネーシャ黒斑''',
    'iapetus': '''Cassini Regio=カッシーニ地域 Roncevaux Terra=ロンスボー大陸 Saragossa Terra=サラゴサ大陸 Toledo Montes=トレド山地 Carcassone Montes=カルカソンヌ山地
Tortelosa Montes=トルトローサ山地 Turgis=テュルジス Roland=ローラン Oliver=オリビエ Charlemagne=シャルルマーニュ Falsaron=ファルサロン''',
    'miranda': '''Elsinore Corona=エルシノア・コロナ Arden Corona=アーデン・コロナ Inverness Corona=インバネス・コロナ Verona Rupes=ベローナ断崖 Mantua Regio=マントバ地域
Ephesus Regio=エフェソス地域 Sicilia Regio=シチリア地域 Dunsinane Regio=ダンシネーン地域 Prospero=プロスペロー Alonso=アロンゾー''',
    'ariel': '''Kachina Chasmata=カチーナ谷 Kewpie Chasma=キューピー谷 Korrigan Chasma=コリガン谷 Brownie Chasma=ブラウニー谷 Sylph Chasma=シルフ谷 Sprite Vallis=スプライト谷
Leprechaun Vallis=レプラコーン谷 Yangoor=ヤンゴール Domovoy=ドモボイ Melusine=メリュジーヌ''',
    'umbriel': 'Wunda=ウンダ Wokolo=ウォコロ Malingee=マリンジー Skynd=スキンド Kanaloa=カナロア Vuver=ブベル',
    'titania': '''Messina Chasmata=メッシーナ谷 Rousillon Rupes=ルシヨン断崖 Belmont Chasma=ベルモント谷 Gertrude=ガートルード Ursula=アーシュラ Calphurnia=カルパーニア
Jessica=ジェシカ Katherine=キャサリン''',
    'oberon': '''Mommur Chasma=モムール谷 Hamlet=ハムレット Macbeth=マクベス Romeo=ロミオ Lear=リア Falstaff=フォルスタッフ Coriolanus=コリオレイナス Othello=オセロ
Caesar=シーザー Antony=アントニー''',
    'triton': '''Monad Regio=モナド地域 Bubembe Regio=ブベンベ地域 Uhlanga Regio=ウランガ地域 Cipango Planum=ジパング高原 Ruach Planitia=ルアハ平原 Tuonela Planitia=トゥオネラ平原
Ryugu Planitia=竜宮平原 Sipapu Planitia=シパプ平原 Leviathan Patera=レビアタン・パテラ Hili=ヒリ Mahilani=マヒラニ Namazu Macula=ナマズ黒斑 Yasu Sulci=ヤス溝''',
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


SCARP = 'Scarp'  # アポロ17号の谷を横切る、細長い断崖
RADIUS = {'mercury': 2439.7, 'venus': 6051.8, 'moon': 1737.4, 'mars': 3389.5}


def span(row, body):
    """地形の範囲。クレーターは円とみなす。極を含むものと、金星(値がつぶれているものが多い)は使わない"""
    edges = [row[key] for key in ('min_lat', 'max_lat', 'min_lon', 'max_lon')]
    if row['code'] in ('AA', 'LG') or body == 'venus' or row['name'] == SCARP or any('*' in edge for edge in edges):
        return None
    if body not in RADIUS and not float(row['diameter'] or 0):  # 衛星では、大きさの値がないものの範囲は、位置の幅で、地形の範囲ではない
        return None
    south, north, west, east = map(float, edges)
    if max(-south, north) > 85 or not 0 < east - west < 200 or south >= north:
        return None
    return [round(value, 2 if float(row['diameter'] or 0) >= 10 else 4) for value in (south, north, west, east)]


def main(folder, bodies):
    for body in bodies or JAPANESE:
        words = JAPANESE[body]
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
        rows, seen = [], set()
        for row in table(archive.read(next(name for name in archive.namelist() if name.endswith('.dbf')))):
            if row['code'] == 'SF' or row['type'].startswith('Satellite'):
                continue
            once = (row['name'], row['center_lat'], row['center_lon'])
            if once in seen:  # 同じものが2度ある(ディオネの Haemon)
                continue
            seen.add(once)
            lon = (float(row['center_lon']) + 180) % 360 - 180
            size = float(row['diameter'] or 0)
            box = span(row, body)
            if box and not size:  # 惑星では、大きさの値がないものは、範囲から求める
                size = math.radians(max(box[1] - box[0], (box[3] - box[2]) * math.cos(math.radians(float(row['center_lat']))))) * RADIUS[body]
            fine = 2 if size >= 10 else 4
            item = [row['name'], round(float(row['center_lat']), fine), round(lon, fine), round(size, 2 if size < 10 else 1) if size < 100 else round(size),
                    'RU' if row['name'] == SCARP else row['code'], pairs.get(row['name']), box]
            while item[-1] is None:
                item.pop()
            rows.append(item)
        rows.sort(key=lambda item: -item[3])
        lost = set(pairs) - {item[0] for item in rows}
        assert not lost, lost
        with open(f'{folder}/{body}-names.json', 'w') as out:
            json.dump(rows, out, ensure_ascii=False, separators=(',', ':'))
        print(body, len(rows), '訳', sum(len(item) > 5 and item[5] is not None for item in rows), '範囲', sum(len(item) > 6 for item in rows), sorted({item[4] for item in rows}))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2:])
