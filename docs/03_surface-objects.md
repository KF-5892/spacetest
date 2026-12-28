# 地表のオブジェクト — 調査の根拠と再現のしかた

- 版数: 1.0
- 作成日: 2026-12-28
- ステータス: 初版
- 関連文書: [02_requirements.md(要件定義書)](./02_requirements.md) の FR-26

## 1. 目的と範囲

自由飛行で降りられる2つの地表(火星・月)に、実際の調査で見つかっている物を、分かっている大きさと集まり方に合わせて置いた。
本書には、その根拠と、事実から離れている点を記録する。

- 対象は自然の物だけで、探査機や足跡などの人工物は含まない。
- 火星の物は自由飛行だけに表示する。ツアーの峡谷飛行の見た目は変えていない。
- 数値は、論文の要旨、探査機関の発表、検索結果に載った抜粋から拾った。**論文の本文は確認していない**ので、展示や教材に使うときは原典に当たること。

---

## 2. 火星

| 物 | 調査で分かっていること | アプリでの再現 |
|---|---|---|
| 岩 | 直径 D(m)以上の岩が地面を覆う割合は k·exp(−q·D)、q = 1.79 + 0.152/k で表せる([Golombek](https://marsoweb.nas.nasa.gov/landingsites/msl/workshops/4th_workshop/talks/Golombek_Rocks_4th_Wkshp.pdf))。k は着陸地点によって違い、フェニックス2%、インサイト約3%、スピリット5%([Golombek ほか 2021](https://resolver.caltech.edu/CaltechAUTHORS:20210823-183722868))、マーズ・パスファインダー19%([Golombek ほか](https://pure.psu.edu/en/publications/rock-size-frequency-distributions-on-mars-and-implications-for-ma/)) | 直径0.2〜4mの岩を同じ式で並べる。k は平地で2〜8%、崖の下で20%あまり |
| 谷壁の落石 | マリネリス峡谷の東端(エオス谷)では、斜面を落ちた最大4mほどの岩が軌道から写っている([HiRISE](https://www.uahirise.org/ESP_046381_1665)) | 崖のふもとに集め、最大を4mにする。急な崖の面には置かない |
| 砂の尾根 | 間隔1〜35m(平均5m)のメガリップルが、風で少しずつ動いている([Silvestro ほか 2020](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7583471/))。より大きな横断砂丘列(TAR)の高さは平均約1.5m([Open University](https://oro.open.ac.uk/55458))。パーサヴィアランスも2025年末から調べている([Space.com](https://www.space.com/space-exploration/mars-rovers/nasa-perseverance-rover-sees-megaripples-on-mars-space-photo-of-the-day-for-jan-7-2026)) | 谷底では、谷に沿う風を横切る高さ0.9〜2.4mの尾根を約24mおきに並べる。平原では、砂の吹きだまりに低い尾根が群れる。岩は尾根を避けて置く |
| 網目状の尾根(ボックスワーク) | キュリオシティが2025年から調べている。高さ約1〜2mの尾根が網目をなし、間のくぼみに砂がたまる。尾根の中央には、地下水の通った割れ目が暗い筋になって残る([JPL](https://www.jpl.nasa.gov/news/nasas-curiosity-rover-sees-martian-spiderwebs-up-close/))。尾根の幅は約5m、くぼみは10〜20m([GSA 2025](https://gsameetings.secure-platform.com/connects25/solicitations/103002/sessiongallery/schedule/items/95386/application/10634)) | 平原の平らな所に、差し渡し400〜600mほどの網目を約2.8kmおきに置く。尾根から尾根までは約21m、高さは1m前後で、所々崩れて途切れる |
| 塵旋風 | 20年分の軌道画像から1,039個が見つかり、373個の動きが追跡された。風は最大で秒速44m(時速約160km)([Bickel ほか 2025](https://www.science.org/doi/10.1126/sciadv.adw5170)、[DLR](https://www.dlr.de/en/latest/news/2025/how-fast-winds-sweep-across-mars))。高さは直径の5〜20倍([Physics Today](https://physicstoday.aip.org/quick-study/dust-devils-on-mars))。軌道からは、明るい塵と暗い影の組で写る([Conway ほか 2025](https://experts.boisestate.edu/en/publications/a-global-survey-for-dust-devil-vortices-on-mars-using-mro-context/)) | 直径14〜66m、高さは直径の6〜12倍。秒速6〜44mで平原を横切り、地面に影を落とす |

---

## 3. 月

| 物 | 調査で分かっていること | アプリでの再現 |
|---|---|---|
| 岩の分布 | 2025年に、北緯60度から南緯60度までの、直径4.5mを超える岩およそ9,400万個の地図ができた。クレーターの周りと急な斜面に集まり、海は高地より密だが小ぶり([Eos](https://eos.org/editor-highlights/nearly-94-million-boulders-mapped-on-the-moon-using-deep-learning)、[Aussel ほか 2025](https://agupubs.onlinelibrary.wiley.com/doi/10.1029/2025JE008981))。平均は約6.5m([ミュンスター大学](https://www.uni-muenster.de/news/view.php?cmdid=15057&lang=en)) | 約8km四方の地形に、直径2m以上の岩を約22,400個、若いクレーターの縁・壁のふもと・谷の壁に多く置く。4.5mを超える岩の平均は約6.2m |
| 岩の寿命 | クレーターの縁にある2mを超える岩は、隕石に砕かれて、4千万〜8千万年で半分に、1億5千万〜3億年で1%に減る([Basilevsky ほか 2013](https://ntrs.nasa.gov/citations/20150001903)) | クレーターの新しさを年代に直し、同じ割合で減らす。古いクレーターの周りに岩はほとんどない |
| 割れた岩 | 直径10mを超える割れた岩が、約13万個数えられている([Rüsch・Bickel 2023](https://doaj.org/article/e1368f20511c46b782f7f4901768ff90)) | 直径8m以上の岩の約3分の1を、割れた2つと破片にする |
| 転がった跡 | 約13万6千件の落石が見つかり、岩の多くは直径7〜10m([Bickel ほか 2020](https://www.sciencedaily.com/releases/2020/06/200608122339.htm))。跡の幅は岩とほぼ同じ(Bickel ほか「Analysis of lunar boulder tracks」) | 若いクレーターの壁から岩を転がし、先端で岩が止まっている跡を88本(長さ75〜670m)残す |
| 縁の大岩 | アポロ16号が訪れたノースレイ・クレーター(直径約0.9km、約5千万年前)の縁に、高さ12m、差し渡し16×20mの岩がある([Apollo Lunar Surface Journal](https://www.nasa.gov/wp-content/uploads/static/history/alsj/a16/a16.house_rock.html)) | 大クレーターの縁に、同じ寸法の岩を1つ置く |
| 縦孔 | 静かの海の縦孔は、直径140〜146m・深さ約20mのすり鉢の底から、直径88〜100mの穴が約105m落ち込む。深さ約40mの所に壁を一周するくぼみがあり、東・西・北に10〜15m以上の張り出しがある([LROC](https://www.lroc.asu.edu/atlases/pits/3))。壁には厚さ1〜13mの溶岩の層が見える([arXiv:2609.11453](https://arxiv.org/pdf/2609.11453) が引く Wagner・Robinson 2014)。2024年には、底から続く横穴がレーダーで報告された([Carrer ほか 2024](https://ui.adsabs.harvard.edu/abs/2024NatAs...8.1119C)) | 同じ寸法の縦孔を1つ、降下地点から左手へ約1.3kmの所に置く。中へ降りられる |

---

## 4. 事実と違う点・推定した点

- **火星は寄せ集めの景色**: ボックスワークがあるのはゲール・クレーターで、マリネリス峡谷ではない。離れた場所の物を1つの景色に集めている。
- **月の岩は実際より多い**: 直径4.5mを超える岩は1km²あたり平均32個で、全球の平均(約2.9個。9,400万個を北緯60度から南緯60度までの面積で割った値)の約11倍ある。見どころになる若いクレーターを多く置いているため。
- **塵旋風は実際より多い**: 出会いやすいよう、常に18個を周りに置いている。
- **縦孔の中は実際より明るい**: 飛びながら形が読み取れるようにした。横穴は入口だけで、奥へは進めない。
- **資料に数値が見つからず、見た目で決めた値**: 火星の崖の下の岩の密度、月の岩が飛び散る範囲とクレーターの大きさごとの最大の岩、割れた岩の割合、跡の本数、塵旋風が消えるまでの時間(3〜5分ほど)。
- **転がり落ちた月の岩の形**: 平たい岩は転がりにくいと考え、丸みのある形だけにした。

## 5. 再現しなかったもの

- **塵旋風の放電**: パーサヴィアランスのマイクの記録から2025年に報告された([JPL](https://www.jpl.nasa.gov/news/nasa-rover-detects-electric-sparks-in-mars-dust-devils-storms/))。飛びながら見える大きさではないと考え、入れていない。
- **月の地面の色**: アルテミスIIの予備報告([NASA](https://science.nasa.gov/feature/artemis-ii-preliminary-lunar-science-report/))も見たが、地面の色は変えていない。

---

## 6. 数値を変える場所

| 変えたいもの | ファイル(`src/world/`) |
|---|---|
| 火星の岩・砂の尾根・網目状の尾根 | `marsobjects.ts` |
| 塵旋風 | `dustdevils.ts` |
| 月の岩の置き場所、転がった跡の道筋 | `moonrocks.ts` |
| 月の岩の並べ方、当たり判定 | `moonobjects.ts` |
| 縦孔の寸法 / 内側の壁と横穴 | `moonpit.ts` / `moonshaft.ts` |
| 岩の形と影 | `rocks.ts` |
| カメラの周りへの並べ方(共通) | `scatter.ts` |

- 物の足元は、画面に描かれている地面の高さに合わせている(`nestedgrid.ts` の `drawnGroundGlsl`)。地面を粗く描いている遠くでも、浮いたり埋まったりしない。
- 物の並びは場所だけで決まる。離れて戻っても、同じ物が同じ所にある。
- 機体は地面から5mより下へは行けない。それでも届く高さの月の大岩と縦孔の壁には、当たり判定がある。
- 画質をLOWにすると、小さな岩(月は直径1m未満、火星は0.8m未満)を省く。
