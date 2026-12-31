# 地球のデータ — 出典と作り方

- 版数: 2.2
- 作成日: 2026-12-30 / 最終更新: 2026-12-31
- 関連文書: [02_requirements.md(要件定義書)](./02_requirements.md) の FR-28・FR-29・NFR-21

地球の見た目は、公開されている観測データと地図データから作っている。本書には、使ったデータと利用条件、加工のしかた、実際と違う点を記録する。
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

---

## 2. 東京・ニューヨーク・パリ

自由飛行で、実在の3つの街に降りられる。中心は、東京が新橋駅、ニューヨークがマンハッタンのマディソン・スクエア、パリがアレクサンドル3世橋の、それぞれすぐ近く(座標は `tools/earth/places.py`)。

### 2.1 使ったデータ

| 使った所 | 元のデータ | 利用条件 |
|---|---|---|
| 建物・道路・線路・公園・水面・街路樹 | [Overture Maps](https://docs.overturemaps.org/attribution) 2026-12-16.0。建物の約98%は [OpenStreetMap](https://www.openstreetmap.org/copyright)、残りは Microsoft ML Buildings と、東京では [Shi ほかの東アジアの建物データ](https://doi.org/10.5281/zenodo.8174931) | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)(東アジアの建物データは CC BY 4.0)。加工した `tiles.bin`・`tall.bin`・`city.json` も ODbL 1.0 で提供する |
| 東京の建物の高さ・形・使い道、地面の標高 | 国土交通省 [PLATEAU](https://www.mlit.go.jp/plateau/) の3D都市モデル(航空測量)。建物は、それを表に直した [FLATEAU](https://source.coop/pacificspatial/flateau) の東京23区(2023年度)と川崎市(2022年度)、屋根の面の高さは [plateau-lod2-mvt](https://github.com/indigo-lab/plateau-lod2-mvt)(2020年度)から読んだ | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。出典と、加工したことを表示する |
| パリの建物の高さと、高さの違う部分の形 | フランス国土地理院(IGN)の [BD TOPO](https://geoservices.ign.fr/bdtopo)(2021年12月版)。ヨーロッパの建物をまとめた [EUBUCCO](https://eubucco.com/) v0.2 の表から、BD TOPO の値だけを読んだ | BD TOPO は [Licence Ouverte](https://www.data.gouv.fr/pages/legal/licences/etalab-2.0)(EUBUCCO の出典一覧による)。出典と版の日付を表示する。EUBUCCO は、[v0.1](https://zenodo.org/record/6524781) が ODbL。v0.2 の利用条件は、書かれた所を見つけられなかった |
| 地面の色、森や市街の割合 | [ESA WorldCover 2021](https://worldcover2021.esa.int/download) と、その元になった Sentinel-2 の合成画像(10m間隔) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| 標高 | [Terrain Tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)。ニューヨークは米国地質調査所の測量(3DEP)、ほかは人工衛星の計測など | 元になった機関ごとの表示 |
| 東京の標高の一部と、3つの街の建物の高さの推定 | Copernicus DEM GLO-30(WorldDEM-30)。屋根や木の上まで含めた標高(30m間隔) | [利用条件](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf)に決められた表示と、運営機関が責任を負わない旨の記載 |

表示の文面は、タイトル画面の「地図と画像の出典」と [public/earth/LICENSE.txt](../public/earth/LICENSE.txt) に載せた。街へ降りる途中の画面にも、OpenStreetMap と Overture Maps の名を出す。

### 2.2 どこまで実際のとおりか

| | 実際のとおり | 推定 | 架空 |
|---|---|---|---|
| 建物 | 中心から7km(高い建物は12.8km)までの、位置と外形。測量や地図で分かる高さ・階数・屋根の形・色 | 分からない高さと屋根の形。低層部と塔の分け方の一部。パリの屋根裏と煙突。使い道からみた外壁の種類 | 窓の並び、外壁の細かな色。7kmより外の家並みすべて |
| 道・線路 | 同じ範囲の、位置と種類、橋と高架 | 幅、高架の高さ | 白線の細かな引き方。7kmより外の道すべて |
| 木 | 地図に1本ずつ載っている街路樹 | 公園や森の中の木は、衛星データで森とされた所に並べる | 枝ぶり、背の高さ |
| 地形と水面 | 中心から164kmまで | 東京23区と川崎市の外にある日本の市街の地面は、屋根まで含めた標高から求めた | 164kmより外は、鏡に映した形が続く |
| 色 | 中心から10kmまでは10m間隔、それより外は粗い衛星写真 | 近くで見る地面の細かなむら | 10kmより外の、畑の区切り |

- 建物の数は、東京が約44万7千、ニューヨークが約17万9千、パリが約23万3千棟。床面積10m²以下(東京の測量では14m²以下)の物は省いた。
- 工事中の建物は、完成後の姿で描いていることがある。
- 郊外の家並みと林は架空だが、市街と森の割合は、その場所の衛星データに合わせている。
- 太陽は、どの街も9月下旬から10月上旬ごろの、昼間の高さと向きに置いた。
- 広告の画面は、色の模様だけを動かしている。実在の広告や商標は描かない(NFR-20)。看板や店名もない。
- 走る車や人、船はいない。

### 2.3 建物の高さの確かさ

高さか階数が測量や地図で分かる建物は、中心から12.8kmまでで、東京の93%、ニューヨークの81%、パリの80%。残りは、建物の広さと形、使い道、人工衛星の測った屋根の高さ、まわりの建物の高さ、前の道の広さから推定した。
地図の高さには、機械による推定値(Microsoft ML Buildings)が混じる。高い建物ほど低く書かれていて、パリの測量と比べると、30〜60mの建物では中央値で14m低い。そこで、分かっている高さには数えず、ほかに手がかりがない建物(ニューヨークの14%、パリの2%)だけに、このずれの分を直した値を使った。ニューヨークの直し方も、パリでの比較による。
高さの分かっている建物を隠して推定し、実際の値と比べた結果は次のとおり(ずれの中央値)。

| 実際の高さ | 東京 | ニューヨーク | パリ |
|---|---|---|---|
| 8m未満 | 12% | 9% | 19% |
| 8〜15m | 12% | 5% | 20% |
| 15〜30m | 24% | 11% | 12% |
| 30〜60m | 28% | 27% | 39% |
| 60m以上 | 58% | 44% | 64% |

高い建物ほど、実際より低く推定しやすい。ただし、名のある高層ビルの多くは、測量か地図に実際の高さが載っている。

ほかに、並んだ道が合流する所では、白線が重なることがある。

### 2.4 東京の測量データの使い方

東京では、建物の外形と高さを PLATEAU の測量から取り、次の場合だけ地図(OpenStreetMap など)を使う。

- **測量のあとに建ったもの**: 測量に載っていない建物と、地図の高さが測量の1.35倍を超える、建て替わったとみられる建物。
- **測量のあとに取り壊されたもの**: 地図で建物がなく、工事中の土地になっている所は、測量の建物を描かない(約2千棟)。
- **部分ごとの形が地図に描かれているもの**: 東京都庁舎や国会議事堂など、約6千棟。
- **測量に載っていない所**: 皇居、国会議事堂、赤坂御用地、防衛省など。皇居と赤坂御用地で高さの分からない建物は、低く抑えた(14mと12mまで)。

高さと形の決め方:

- 屋根の面ごとの高さが分かる建物(約2,800棟)は、低層部と塔のような段に分けた。塔だけの外形が地図にある建物は、それを使った。どちらもない建物でも、屋根の高さの中央値よりいちばん高い所がずっと高ければ、真ん中に一段高い所を作った。その位置と広さは推定で、実際と違うことがある。
- 平らな屋上の高さは、屋根の面があればその高さ、なければ中央値とした。60m以上の塔では、吹き抜けや低層部のために、中央値が実際の屋上より3〜17m低く出る(屋根の面が分かる建物で確かめた)ので、いちばん高い所の95%を屋上とした。
- 小さい建物の屋根は、中央値といちばん高い所の差から、傾いた屋根か平らな屋根かを決めた。
- 描く量を抑えるため、測量の外形の1m以下の出入り(中心から7kmより外では2m以下)は省いた。
- 高い建物では、測量がいちばん上まで届いていないことがある(新宿三井ビルディングは測量で207m、地図の公称値で約225m)。地図に高さが書かれ、階数と釣り合っていれば、そこまで延ばした(約200棟)。
- 地図にも測量にも高さのない新しい塔は、手で高さを与えた(`tools/earth/places.py` の `heights`)。出典は、[東京ミッドタウン日本橋の塔](https://www.watch.impress.co.jp/docs/news/2146690.html)、[TOFROM YAESU TOWER](https://www.watch.impress.co.jp/docs/news/2089721.html)、[BLUE FRONT SHIBAURA](https://www.skyscrapercenter.com/complex/6489)、[THE LINKPILLAR 2](https://www.skyscrapercenter.com/building/takanawa-gateway-city-complex-ii/43116)、[赤坂トラストタワーと虎ノ門アルセアタワー](https://skyskysky.net/construction-japan/13tokyo/00-1.html)(どれも〔抜粋〕)。日本橋と八重洲の塔は、低層部の高さと塔の広さが推定。
- 2025年に廃止された[東京高速道路](https://www.toshiseibi.metro.tokyo.lg.jp/bunyabetsu/kotsu_butsuryu/kk_arikata.html)〔抜粋〕の下の店舗ビル14棟(銀座コリドー街など)は、2階建てとみて10mにした。
- 地面は、建物の足もとの標高に合わせた。測量した建物の99%で、描いた地面との差は2m以内。海面より低い土地は、海に沈まないよう、海面より約1.6m高く描いている。

### 2.5 パリの測量データの使い方

パリでは、建物の外形は地図(OpenStreetMap)から、高さは BD TOPO の測量から取った。

- **測量の高さ**: 地面から、建物のふちのいちばん高い所(軒や雨どい)まで。屋根の頂上の高さは載っていない。中心から12.8kmまでの測量の外形は約70万9千で、地図の建物の79%に高さを当てられた。1つの建物が、測量で高さの違う部分に分かれていれば、分けて描く(約9,400棟)。
- **地図の高さを使う建物**: 高さ45m以上、とがった屋根とドーム、測量に載っていないもの。中心部の外では、20m以上で測量の1.35倍を超えるものも、測量のあとに建て替わったとみて地図に合わせる。石造りの古い街並みが続く中心部では、地図の高さが屋根や塔まで含むことが多いので、測量を優先する。
- **屋根裏**: 石造りの建物では、測量の「軒」は屋根裏の階の上の端を指すとみられる(ヴォージュ広場で15.4m、ヴァンドーム広場で20.5m)。そこで、屋根の頂上を測量より1.2m高くし、頂上から4.6m下を壁の上の端として、そのあいだを斜めの屋根にした。1.2mは、地図に全体の高さも書かれている建物と比べて決めた。壁の上の端の位置は推定。
- **となりとの境**: 斜めの屋根は、通りや中庭に面した側だけに付ける。となりの建物と接する側は、窓のない垂直な壁にした。その壁の上に並ぶ煙突は、数も位置も推定。
- **宮殿や役所、学校**: 大きな石造りの建物は、1階に店のない、階の高い外壁で描く。オルセー美術館、グラン・パレ、プティ・パレは、使い道からは分からないので、手で指定した(`tools/earth/places.py` の `palaces`)。
- **ルーヴル宮の中庭のピラミッド**: 地図の材料と屋根の形に従い、ガラスで描く。

### 2.6 地図の描き方に合わせた直し

OpenStreetMap では、建物の部分ごとの形と高さの描き方が、人によって違う。次のように直した(数はパリとニューヨークの合計)。東京は、この直しを入れて作り直しても17棟しか変わらなかったので、前に作ったデータのまま。

- 部分の外形だけがあり、高さがほとんど書かれていない建物は、部分を使わず、全体の外形と高さで描く(約900棟)。塔の高さだけが書かれているものは、部分を使う。
- 低い付属棟だけが部分として描かれている建物も、全体の外形で描く(約700棟)。
- 建物の外形が、いちばん高い部分として重ねて描かれているときは、それを除き、段のある形が見えるようにする(約50棟)。

ニューヨークでは、地図に完成後の高さで載っている [2ワールドトレードセンター](https://www.newyorkyimby.com/2026/05/2-world-trade-center-resumes-construction-in-financial-district-manhattan.html)と[343マディソン](https://newyorkyimby.com/2026/12/343-madison-avenues-steel-superstructure-rises-in-midtown-east-manhattan.html)を、2026年末の工事の進み具合に合わせて低くした(15mと40m。おおよその値)。

### 2.7 作り込んだ建造物

地図の外形だけでは形にならない塔や像は、公表されている寸法で形を作った。位置と向きは、地図の輪郭に合わせてある。

| 建造物 | 寸法 | 出典 |
|---|---|---|
| 東京タワー | 高さ333m、展望台150mと250m | [東京タワー](https://www.tokyotower.co.jp/plan/towerpedia/)〔抜粋〕 |
| 東京スカイツリー | 高さ634m、足もとは1辺約68mの三角形、展望台350mと450m | [東京スカイツリー](https://www.tokyo-skytree.jp/about/outline/)〔抜粋〕、[形](https://en.tokyo-skytree.jp/about/design/)〔抜粋〕 |
| レインボーブリッジ | 塔の間570m、塔の高さ126m | [首都高速道路](https://www.shutoko.jp/fun/lightup/rainbowbridge/overview/)〔抜粋〕 |
| 自由の女神 | 地面から93m、像だけで46m | [米国国立公園局](https://www.nps.gov/stli/learn/statue-of-liberty-facts.htm)〔抜粋〕 |
| ブルックリン橋 | 塔の間486m、塔の高さ84m | [ニューヨーク市](https://www.nyc.gov/html/dot/html/infrastructure/brooklyn-bridge.shtml)〔抜粋〕 |
| 五重塔 | 浅草寺は地面から53.32m(うち土台の建物が約5m)、上野の旧寛永寺は36m | [浅草寺](https://livejapan.com/ja/in-tokyo/in-pref-tokyo/in-asakusa/spot-lj0001934/)〔抜粋〕、[旧寛永寺](https://livejapan.com/ja/in-tokyo/in-pref-tokyo/in-ueno/spot-lj0001942/)〔抜粋〕 |
| エッフェル塔 | 高さ330m | [エッフェル塔](https://www.toureiffel.paris/fr/le-monument/chiffres-cle)〔抜粋〕 |

マンハッタン橋・ウィリアムズバーグ橋・ロバート・F・ケネディ橋の塔も同じ方法で作ったが、高さの出典は確かめていない。細かい部材の太さや数は、写真で見た印象に近づけたもので、図面のとおりではない。五重塔の段ごとの寸法の割合も、代表的な塔に合わせた推定。

### 2.8 解説カードの数値

3つの街と18の見どころの解説は、公的機関や施設の公式の記述をもとにした。どれも原典のページを開けず、検索結果に載った抜粋で確かめたもの〔抜粋〕なので、数値を書き換えるときは原典に当たること。カードに載せきれなかった出典は次のとおり。

- 東京: [台地と低地](https://www.kankyo1.metro.tokyo.lg.jp/groundwater/1227/pdf/Sustainablegroundwater_1_3.pdf)、[江戸城の天守](https://www.library.metro.tokyo.lg.jp/collection/features/digital_showcase/001/03/index.html)、[渋谷の谷の深さ](https://files.city.shibuya.tokyo.jp/assets/12995aba8b194961be709ba879857f70/9467557e80644f5da9f1b1a6f9a80dce/assets_detail_files_kurashi_machi_pdf_shibuya_vision2.pdf)、[交差点の歴史](https://jafmate.jp/essay/road_trivia_20231225.html)、[渋谷川](https://www.kensetsu.metro.tokyo.lg.jp/documents/d/kensetsu/2026-03-25-111731-042)、[渋谷駅の上のビル](https://www.shibuya-scramble-square.com/faq/)、[レインボーブリッジの輪の道](https://www.kouwan.metro.tokyo.lg.jp/documents/d/kouwan/18790_03kanriuneir5)
- ニューヨーク: [自由の女神の砦](https://www.nps.gov/places/000/fort-wood.htm)と[色](https://www.nps.gov/articles/000/stli-liberty-island-650003.htm)、[タイムズスクエアの人出](https://www.timessquarenyc.org/business-community/market-research-data)と[年越しの球](https://onetimessquare.com/new-years-eve-ball/facts)、[セントラルパークの土](https://www.centralparknyc.org/articles/central-park-history)と[セネカ・ビレッジ](https://www.centralparknyc.org/seneca-village-history)
- パリ: [建物の高さの上限](https://www.data.gouv.fr/datasets/plu-bioclimatique-hauteur-maximale-constructible)と[道幅の決まり](https://passerelles.essentiels.bnf.fr/fr/article/5744d0b2-a5cd-414e-80f7-f008254fb4ac-trois-siecles-reglementation-evolution-lois-sur-construction-immeubles-parisiens)、[エッフェル塔の伸び縮み](https://www.toureiffel.paris/fr/actualites/histoire-et-culture/pourquoi-la-tour-eiffel-change-de-taille)、[凱旋門の寸法](https://accessibilite.monuments-nationaux.fr/Monument/paris-arc-de-triomphe)と[12本の大通り](https://parisjetaime.com/eng/transport/place-charles-de-gaulle-p1968)、[ルーヴル宮のピラミッド](https://structurae.net/en/structures/louvre-pyramid)、[ノートルダム大聖堂の長さ](https://www.notredamedeparis.fr/en/la-cathedrale/les-informations-insolites/la-cathedrale-en-chiffres)と[骨組みの再建](https://rebatirnotredamedeparis.fr/en/securing-the-site/reconstruction-of-the-frameworks-and-spire)、[サクレ・クール寺院の高さ](https://parisjetaime.com/eng/culture/basilique-du-sacre-coeur-de-montmartre-p3526)、[石こうの採掘](https://www.paris.fr/pages/les-carrieres-de-paris-visite-avec-des-experts-18949)

---

## 3. 街のファイルと描き方

| ファイル(街ごと) | 中身 | 大きさ |
|---|---|---|
| `ground0〜2.webp` | 衛星写真。中心から10km・41km・164kmまでの3枚。不透明度は陸の割合 | 合わせて約1.6MB |
| `cover.webp`・`cover-wide.webp` | 森と市街の割合。41kmまでと164kmまで | 約0.3MB、約0.1〜0.2MB |
| `land.bin` | 標高。20m・80m・320m間隔の3枚 | 約1MB |
| `tall.bin` | 高さ28m以上の建物と、名のある橋の手がかり。12.8kmまで | 0.4〜1.0MB |
| `tiles.bin`・`city.json` | 1km四方ごとの、建物・道路・水面・木。7kmまで | 4.0〜7.3MB |

- 街のファイルは、地球の近くで降りる街を選んでから取り寄せる。降りるまでに要るのは4〜5MBで、`tiles.bin` は、飛んでいる場所のまわりの1km四方だけを読む。サーバが部分的な読み出し(HTTP Range)に対応していなければ、全体を読む。
- 建物などの形は、裏の処理(Web Worker)が、カメラのまわりの1km四方ごとに組み立てる。離れた所の形は捨てる。
- 道路・白線・公園・建物の影は、地面の絵として真上から描き、カメラが動いた分だけ書き足す。画像のファイルは使わない。
- 窓は、壁の上の位置から計算して描く。遠くでは窓と壁の平均の色になるので、ちらつかない。

コードは `src/world/city/` にある。データの並びを変えるときは、`tools/earth/city.py` と `src/world/city/tile.ts`・`unpack.ts` を合わせて直す。

## 4. 作り直すには

取り寄せたファイルは、環境変数 `EARTH_CACHE` の場所に貯めて使い回す。

**宇宙から見た地球**: Python 3 と、numpy・scipy・h5py・Pillow を使う。NASA の2枚の画像は、同じものを含む配布パッケージ(PyPI の `basemap-data` と、npm の `@nasaworldwind/worldwind`)から取り出し、その場所を渡す。

```bash
python tools/earth/globe.py bmng.jpg dnb_land_ocean_ice_2012.png
```

**街**: 上に加えて、rasterio・pyarrow・shapely・pyproj・scikit-learn を使う。1つの街に、初回の取り寄せを除いて4〜9分かかる(4コアの計算機の場合)。

東京では、先に屋根の面のデータを取り寄せておく。建物の測量データ(東京は約600MB、パリは約220MB)は、初回に自動で取り寄せる。

```bash
git clone --depth 1 https://github.com/indigo-lab/plateau-lod2-mvt "$EARTH_CACHE/plateau-lod2-mvt"
```

標高と写真、建物と道の順に作る。

```bash
python tools/earth/ground.py tokyo
```

```bash
python tools/earth/city.py tokyo
```

`tokyo` のところには、`newyork` と `paris` も指定できる。街を増やすときは、`tools/earth/places.py` の `PLACES` と、`src/world/city/places.ts`・`palette.ts` に加える。
