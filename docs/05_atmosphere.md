# 大気と気温 — 調査の根拠と計器の作り方

- 版数: 1.0
- 作成日: 2026-12-30 / 最終更新: 2026-12-30
- 関連文書: [02_requirements.md(要件定義書)](./02_requirements.md) の FR-34

## 1. 目的と範囲

計器盤の気温計・気圧計と、大気の解説カードは、地球・月・火星の大気を調べた数値から作っている。
本書には、その根拠と、計器の値の求め方、実際と違う点を記録する。

出典の印は [03_surface-objects.md](./03_surface-objects.md) と同じ。〔本文〕は論文や報告書の該当箇所、〔予稿〕は学会の予稿、〔要旨〕は要旨、〔広報〕は研究機関の解説ページを読んだもの。〔抜粋〕は、原典を開けず、検索結果に載った抜粋だけを見たもの。〔要約〕は、原典を機械で要約した文だけを見たもの。

---

## 2. 調査で分かったこと

### 2.1 地球

| 項目 | 分かっていること |
|---|---|
| 成分 | 乾いた空気は、窒素78.08%、酸素20.95%、アルゴン0.93%。水蒸気は、これとは別に最大4%ほど([NOAA](https://www.noaa.gov/jetstream/atmosphere)〔抜粋〕)。[NASA](https://science.nasa.gov/earth/facts/)〔広報〕でも、窒素78%、酸素21%、その他1% |
| 二酸化炭素 | 2026年9月の世界の平均は425.14ppm(約0.043%)([NOAA](https://gml.noaa.gov/ccgg/trends/global.html)〔抜粋〕) |
| 高さごとの気温 | 平均の空気を表す「標準大気(1976年)」([NASAの記録](https://ntrs.nasa.gov/citations/19770009539))では、海面で15℃、1013.25hPa。高さ11kmまで1kmごとに6.5℃下がり、20kmまで−56.5℃のまま変わらず、47kmの−2.5℃まで上がったあと、また下がる([Liew ほか 2005](https://ntrs.nasa.gov/api/citations/20050207438/downloads/20050207438.pdf)〔本文〕の付録)。高さ86〜91kmは−86.3℃、110kmで−33℃、120kmで87℃([Minzner 1976](https://ntrs.nasa.gov/api/citations/19770003812/downloads/19770003812.pdf)〔本文〕) |
| 9月の平年値(1991〜2020年) | 東京は平均23.3℃、最高27.5℃、海面の気圧1013.0hPa([気象庁](https://www.data.jma.go.jp/stats/etrn/view/nml_sfc_ym.php?prec_no=44&block_no=47662)〔抜粋〕)。ニューヨークのセントラルパークは平均20.7℃、最高24.6℃([米国国立気象局](https://www.weather.gov/media/okx/Climate/CentralPark/nycnormals.pdf)〔抜粋〕)。パリのモンスリ公園は平均17.2℃、最高21.5℃([フランス気象局](https://donneespubliques.meteofrance.fr/FichesClim/FICHECLIM_75114001.pdf)〔抜粋〕)。小笠原の父島は平均27.7℃、海面の気圧1011.5hPa([気象庁](https://www.data.jma.go.jp/stats/etrn/view/nml_sfc_ym.php?prec_no=44&block_no=47971)〔抜粋〕) |
| 小笠原の海の水温 | 父島の港の9月の平年値は27.6℃([東京都](https://www.ifarc.metro.tokyo.lg.jp/survey/uploads/c1cc4124e605d9b49c6efe7b10e1058f.pdf)〔抜粋〕)。9月の深さ100mで約21℃、200mで約18℃、400mで14.3〜15.0℃、500mで11.5〜12.0℃([東京都](https://www.ifarc.metro.tokyo.lg.jp/survey/uploads/1830daf7dd93409c9cb10034ac2aea43.pdf)〔抜粋〕)。12月の測定では、600mで10.5℃、800mで6.2℃、1,000mで4.1℃([北海道大学](https://eprints.lib.hokudai.ac.jp/repo/huscap/all/64982/Data.Rec.Oceanogr.Obs.Expl.Fish.58.61.pdf)〔抜粋〕) |
| 水圧と塩分 | 水圧は、10mもぐるごとに約1気圧増える([NOAA](https://oceanexplorer.noaa.gov/ocean-fact/animal-pressure/)〔広報〕)。塩分は、海水1kgに約35g([ロジャー・ウィリアムズ大学](https://rwu.pressbooks.pub/webboceanography/chapter/5-3-salinity-patterns/)〔抜粋〕) |

### 2.2 月

| 項目 | 分かっていること |
|---|---|
| 気圧 | 夜の側で約3×10⁻¹²hPa。1cm³に約20万個の粒しかない([NASA](https://nssdc.gsfc.nasa.gov/planetary/factsheet/moonfact.html)〔抜粋〕)。昼の側は、確かな測定がない([Wang ほか 2011](https://arxiv.org/pdf/1108.0727)〔抜粋〕) |
| 成分 | ヘリウム、ネオン、アルゴン、水素が主で、ナトリウムとカリウムもごくわずかにある([NASA](https://ntrs.nasa.gov/api/citations/19980218941/downloads/19980218941.pdf)、[Space Science Reviews 2021](https://link.springer.com/article/10.1007/s11214-021-00833-8)、[アルゴンの分布の研究](https://arxiv.org/pdf/1612.02414)〔抜粋〕) |
| 赤道の地面 | 正午に387〜397K(114〜124℃)、夜明け前に約95K(−178℃)。月を回る探査機LROが測った値([Kim ほか 2026](https://arxiv.org/pdf/2609.06496)〔本文〕が引く Williams ほか 2017) |
| 南緯69度の地面 | 2023年に着陸したチャンドラヤーン3号の測定では約330K(57℃)で、軌道からの観測による見積もり(273〜300K)より高かった([Durga Prasad ほか 2025](https://www.hou.usra.edu/meetings/lpsc2025/pdf/1951.pdf)〔予稿〕)。6度傾いた日なたの斜面で82℃、1m離れた平らな所で59℃という発表もある([インド宇宙研究機関](https://www.isro.gov.in/India_Bags_Credit_First-Ever_In-Situ_Measurement.html)〔抜粋〕) |
| 縦孔の中 | 日の当たらない所は約17℃で、昼も夜もほとんど変わらない([Horvath ほか 2022](https://agupubs.onlinelibrary.wiley.com/doi/10.1029/2022GL099710)〔抜粋〕、[Iordachescu ほか 2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC10039948/)〔要約〕) |
| 太陽嵐の影響 | 2024年5月の太陽嵐で、昼の側の気体が10倍以上に増えた([インド宇宙研究機関](https://www.isro.gov.in/Chandrayaan-2_Coronal_Mass_Ejections_Lunar_Exosphere.html)〔抜粋〕) |

### 2.3 火星

| 項目 | 分かっていること |
|---|---|
| 成分 | ゲール・クレーターでの年平均は、二酸化炭素95.1%、窒素2.59%、アルゴン1.94%、酸素0.16%、一酸化炭素0.06%([Trainer ほか 2019](https://researchportal.northumbria.ac.uk/en/publications/seasonal-variations-in-atmospheric-composition-as-measured-in-gal/)〔抜粋〕) |
| 気圧 | 平均は6.36hPaで、季節により4.0〜8.7hPa([NASA](https://nssdc.gsfc.nasa.gov/planetary/factsheet/marsfact.html)〔抜粋〕)。ジェゼロ・クレーターでは、1日の平均が7.61hPaから6.25hPaまで下がった。二酸化炭素が極で凍ったり、空気に戻ったりするためである([Sánchez-Lavega ほか 2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC10078360/)〔本文〕) |
| 高さごとの気温と気圧 | バイキング1号が、1976年に着陸しながら測った。地面の近くで238K(−35℃)、7.62hPa。高さ約40kmまで、1kmごとに約1.6℃下がり、その上では大きく波打つ([Seiff・Kirk 1977](https://ntrs.nasa.gov/citations/19780027519)〔要旨〕)。計器に使った高さごとの値は、同じ論文の[表](https://pds-atmospheres.nmsu.edu/data_and_services/atmospheres_data/MARS/viking/logs/Seiff%20JGR%201977.pdf)〔抜粋〕 |
| 1日の気温 | ジェゼロ・クレーターの空気は−83〜−23℃。地面は、夜明け前の−83℃から正午の5℃まで変わる([NASA](https://science.nasa.gov/blog/daily-records-of-atmospheric-temperature-with-perseverance/)〔広報〕)。バイキング1号の着陸地点の空気は、日の出に約188K(−85℃)、昼すぎに約244K(−29℃)([Hess ほか 1976](https://ntrs.nasa.gov/citations/19770028936)〔要旨〕) |
| 温度と風の幅 | 地面の温度は、極の夜の−128℃から、赤道の真昼の27℃まで。平均は−53℃。風は1秒に0〜約10mで、突風は約40m([NASA](https://www.jpl.nasa.gov/news/press_kits/insight/launch/facts/mars-at-a-glance/)〔広報〕) |
| 地面のすぐ上 | 正午には、地面から離れるにつれて、1mあたり約35℃の割合で冷たくなる([Nature Geoscience 2023](https://www.nature.com/articles/s41561-022-01084-0)〔抜粋〕) |
| 塵旋風の中の気圧 | まわりより0.5〜7Pa低い(Sánchez-Lavega ほか 2023〔要約〕)。深いものでは7.7Pa([EPSC-DPS2025-343](https://meetingorganizer.copernicus.org/EPSC-DPS2025/EPSC-DPS2025-343.html)〔抜粋〕)。塵を巻き上げるのは、約2.6Paを超えるもの([Martínez-Cava・Franchini 2026](https://arxiv.org/pdf/2612.08025)〔抜粋〕) |
| マリネリス峡谷の深さ | 最も深い所は基準面より5km低く、まわりの台地は4km高い([ESA](https://www.esa.int/Science_Exploration/Space_Science/Mars_Express/Mars_how_low_can_you_go)〔広報〕) |
| 音と放電 | 低い音は1秒に約240m、高い音は約250m進む([NASA](https://www.jpl.nasa.gov/news/what-sounds-captured-by-nasas-perseverance-rover-reveal-about-mars/)〔広報〕)。探査車は放電を55回とらえ、うち16回は塵旋風が真上を通ったときだった([NASA 2025](https://www.jpl.nasa.gov/news/nasa-rover-detects-electric-sparks-in-mars-dust-devils-storms/)〔広報〕) |

### 2.4 宇宙

国際宇宙ステーションの外側は、日なたで約121℃、日かげで約−157℃になる([ESA](https://www.esa.int/media/bathed-in-sunlight)〔広報〕)。

---

## 3. 計器の値の求め方

気温計と気圧計は、測る物に合わせて名前が変わる。

| 場所 | 温度 | 圧力 |
|---|---|---|
| 街と、海の上 | 「気温」。海面での値(次の表)から、1km昇るごとに6.5℃下げる | 「気圧」。海面での値 p₀ から、p₀ × (1 − 0.0065 × 高さ(m) ÷ 海面の気温(K))^5.256 で求める |
| 海の中 | 「水温」。2.1の値を直線でつなぐ。深さ600mより下は12月の測定 | 「水圧」。海水の重さで1mごとに100.45hPa増やし、気圧の何倍かで示す |
| 月 | 「地面」。機体の真下の、地面の温度 | 夜の側の3×10⁻¹²hPa。「ほぼ0」と示す |
| 火星 | 「気温」。バイキング1号が午後4時ごろに測った値を直線でつなぐ | 「気圧」。同じ測定の値を、桁数でつなぐ。塵旋風の中では、最大0.05hPa(5Pa)下がる |
| 宇宙 | 「船体」。日なたでは394K ÷ √(太陽からの距離。天文単位)、天体のかげでは116K | 「ほぼ0」と示す |

### 3.1 地球の海面での値

街の太陽の高さと向きは、9月下旬から10月上旬ごろに合わせてある。そこで気温も、9月の平年値から、画面の時刻に近いものを選んだ。海も9月の値にそろえた。

| 降りる所 | 時刻 | 気温 | 気圧 |
|---|---|---|---|
| 東京 | 朝 | 23.3℃(平均) | 1013.0hPa |
| ニューヨーク | 昼すぎ | 24.6℃(最高) | 1013.25hPa(平年値が見つからず、標準大気の値) |
| パリ | 昼前 | 19.4℃(平均と最高の中間) | 1013.25hPa(同上) |
| 小笠原の海 | 昼 | 27.7℃(平均) | 1011.5hPa |

### 3.2 月の地面の温度

- **日なた**: 受けた熱を、すべて赤外線で返すと考える。温度(K)の4乗は、392の4乗に、地面から見た太陽の高さの正弦をかけ、日かげの温度の4乗を足したもの。392Kは、赤道の正午の387〜397Kの中ほど。上空から見た昼の温度は、この考え方でおおよそ表せるとされる([Wu ほか 2020](https://arxiv.org/pdf/2003.09646)〔本文〕)。
- **日かげ**: 155K(−118℃)。まわりの日なたから届く光と赤外線だけで暖まるとして、クレーターの平均の深さ(直径の0.14倍)、光の反射(12%)、赤外線の出しやすさ(95%)から計算した。この3つの値は [Hayne ほか 2020](https://arxiv.org/pdf/2005.05369)〔本文〕による。
- **縦孔の中**: 17℃。
- 日の当たり方と地面の傾きは、画面に描いている地形のデータから読む。

### 3.3 火星の谷底

マリネリス峡谷の底は、バイキング1号の着陸地点より1.4km低いとした。峡谷の最も深い所は基準面より5km低く、着陸地点は3.6km低い。ただし、3.6kmは出典を確かめられていない。
測定のうち下の2点の傾きのまま延ばすと、谷底は−31.2℃、8.60hPaになる。

### 3.4 ツアー

ツアーでも同じ計器が動く。月をめぐる間とワープの間は船体の温度で、火星へ近づくにつれて121℃から46℃まで下がる。火星では、画面が砂塵に包まれる間に空気の中へ入り、抜ける間に宇宙へ戻る。

### 3.5 表示のしかた

- 値は、少し遅れてなめらかに追う。測る物が変わったとき(空気から海の中へ、宇宙から火星へなど)は、すぐに切り替える。
- 気圧計の目盛りは、桁数で割り振ってある。火星・地球・深海の気圧の位置に、名前を付けた。
- 成分は、計器盤に多い順で3つ、解説カードに4つを出す。水蒸気は含まない。スマホの計器盤には、気温と気圧だけを出す。
- 解説カードのグラフには、高さごとの気温(海では、深さごとの水温)と、今いる所を示す。グラフをなぞると、その高さの値を読める。地球と火星は、同じ目盛りで見比べられる。

---

## 4. 計算と測定の比べ合わせ

| 場所 | 計器の値 | 測定や、ほかの見積もり |
|---|---|---|
| 月の赤道の正午 | 121℃ | 114〜124℃ |
| 月の南緯69度。太陽が最も高いとき(約22度) | 平らな所で39℃、6度の斜面で56℃ | 着陸機の測定は、平らな所で約57〜59℃、斜面で82℃。軌道からの観測による見積もりは0〜27℃ |
| マリネリス峡谷の底の気圧 | 8.6hPa | 測定は見つからなかった。基準面の気圧を5.1〜6.36hPaとした計算では、8.0〜10.0hPa。5.1hPaは [Smith・Zuber 1999](https://ntrs.nasa.gov/citations/19990115808)〔要旨〕による |
| 深さ100mの水圧 | 10.9気圧 | 「10mごとに1気圧」とすると、海面の1気圧と合わせて11気圧 |

---

## 5. 実際と違う点

- 天気、風、湿度、1日や季節の移り変わりはない。地球は9月、火星は1976年の夏の午後4時ごろの値のままで、今日の天気でもない。
- 街の値は、街の中の1か所の平年値から求めた。日なたと日かげ、ビルの谷間、川べりの違いはない。
- 火星の、地面のすぐ上の急な温度の変化は入れていない。
- 火星の高さ100kmより上は、測定がないので、その下の傾きのまま延ばしている。ツアーで空気に出入りする、短い間だけ通る。
- 月の地面は、日が当たるとすぐに暖まるものとしている。実際には、熱をためて遅れて変わる。南緯69度での比べ合わせのとおり、着陸機の測定より低めに出る所がある。
- 月の気圧は、昼と夜で変えていない。
- 船体の温度は、船の材料や向きで大きく変わる。実際には、日なたと日かげを出入りしても、これほどすぐには変わらない。
- この画面では、火星を実際よりずっと地球の近くに置いている。太陽からの距離は、地球と火星の間のどこにいるかから決めている。

---

## 6. 実装のメモ

| 内容 | ファイル(`src/`) |
|---|---|
| 値の表と式 | `atmosphere.ts` |
| 計器 / 高さごとの気温のグラフ | `ui/gauges.ts` / `ui/profile.ts` |
| 解説カードの文 | `cards.ts` の `AIR_CARDS` |
| 場所ごとの測り方 | それぞれの地表の `sense()`、街の値は `world/city/places.ts`、宇宙とツアーは `main.ts` |

- 本書の数値を直したら、`atmosphere.ts` と `cards.ts` も合わせる。
- 計器の文字は、変わったときだけ書き換える。
