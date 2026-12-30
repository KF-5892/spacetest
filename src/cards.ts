// 解説カードの中身(FR-22)。天体や見どころの名前で引く。
// 数値の根拠は、月・火星・海の見どころは docs/03_surface-objects.md に、街は docs/04_earth-data.md に、確認の度合いとともにまとめてある

export interface Card {
  readonly figures: readonly (readonly [name: string, value: string])[];
  readonly text: string;
  readonly note?: string; // この画面での見せ方が、実際と違うところ
  readonly sources: readonly (readonly [name: string, url: string])[];
}

export const CARDS: Readonly<Record<string, Card | undefined>> = {
  地球: {
    figures: [
      ['直径', '12,756 km'],
      ['太陽から', '約1億5,000万 km'],
      ['海の広さ', '表面の約71%'],
    ],
    text: '水が液体のままでいられる気温に恵まれ、生き物にあふれた惑星です。海の深さは平均約3.6 kmで、火山のほとんどは海の底に隠れています。',
    sources: [['NASA', 'https://science.nasa.gov/earth/facts/']],
  },
  月: {
    figures: [
      ['直径', '3,475 km'],
      ['地球から', '平均38万4,400 km'],
      ['重力', '地球の約6分の1'],
    ],
    text: '地球との間には、地球が30個並びます。暗く見える「海」は、大昔の溶岩が固まった平原です。日なたは約127℃まで熱くなり、日の当たらない所は約−173℃まで冷えます。',
    note: 'この画面では、実際の約8分の1の近さに置いています。',
    sources: [['NASA', 'https://science.nasa.gov/moon/facts/']],
  },
  火星: {
    figures: [
      ['直径', '約6,780 km'],
      ['太陽から', '約2億2,800万 km'],
      ['1日の長さ', '24.6時間'],
    ],
    text: '赤いのは、土に含まれる鉄がさびているためです。太陽系で最も大きい峡谷、マリネリス峡谷があります。長さは約3,870 km、最も深い所は約9.3 kmです。',
    note: 'この画面では、実際よりずっと地球の近くに置いています。',
    sources: [['NASA', 'https://science.nasa.gov/mars/facts/']],
  },

  巨大サンゴ: {
    figures: [
      ['大きさ', '34 × 32 m'],
      ['高さ', '5.5 m'],
      ['見つかった所', 'ソロモン諸島'],
    ],
    text: '2024年に見つかった、シコロサンゴの仲間の群体と同じ大きさです。2026年には、グレートバリアリーフで長さ111 mのサンゴも報告されました。',
    sources: [['巨大な群体の論文', 'https://researchonline.jcu.edu.au/92751/1/92751.pdf']],
  },
  火山島: {
    figures: [
      ['高さ', '約250 m'],
      ['火口の直径', '570 m'],
      ['島の大きさ', '約2.5 km四方'],
    ],
    text: '小笠原の西之島を、2020年の噴火のあとの姿に合わせました。2013年からの噴火で、新しい陸地が海の上に広がった島です。まわりの海は、火山の成分で色が変わっています。',
    sources: [['Maeno ほか 2021', 'https://www.frontiersin.org/journals/earth-science/articles/10.3389/feart.2021.773819/full']],
  },
  熱水噴出孔: {
    figures: [
      ['煙突の高さ', '40 m'],
      ['頂上の水深', '約711 m'],
      ['熱水の温度', '242〜280℃'],
    ],
    text: '海底にしみ込んだ水が、マグマに熱せられて噴き出す所です。熱水に溶けていた金属が、冷たい海水に触れて固まり、煙のような粒と煙突になります。2026年に東青ヶ島カルデラで報告された煙突に合わせました。',
    sources: [['Scientific Reports 2026', 'https://doi.org/10.1038/s41598-026-58760-z']],
  },

  できたてのクレーター: {
    figures: [
      ['直径', '222 m'],
      ['深さ', '43 m'],
      ['できた時期', '2024年の春'],
    ],
    text: '太陽系で見つかっている、今の時代にできたクレーターの中で最大です。月でこの規模の衝突が起きるのは、132年に1度ほど。明るい岩くずが、中心から最大360 m先まで覆っています。',
    sources: [['Robinson ほか 2026', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC13580579/']],
  },
  縦孔: {
    figures: [
      ['穴の直径', '88〜100 m'],
      ['深さ', '112〜135 m'],
      ['ある所', '静かの海'],
    ],
    text: '溶岩が流れたあとの空洞の、天井が抜けた穴だという説がありますが、まだ確かめられていません。2024年には、底から横穴が続いていると、レーダーの観測で報告されました。中へ降りられます。',
    sources: [['Wagner・Robinson 2026', 'https://www.hou.usra.edu/meetings/lpsc2026/pdf/1627.pdf']],
  },
  若い尾根: {
    figures: [
      ['高さ', '7〜14 m'],
      ['幅', '約100 m'],
      ['できた時期', '5千万〜3億1千万年前'],
    ],
    text: '月の海の表面が、押し縮められて盛り上がった尾根です。月全体がわずかに縮んだことと、地球の引力の影響でできたと考えられています。月の歴史の中では、ごく最近のものです。',
    sources: [['Nypaver ほか 2025', 'https://iopscience.iop.org/article/10.3847/PSJ/ae226a']],
  },

  斜面の暗い筋: {
    figures: [
      ['幅', '0.5〜5 m'],
      ['長さ', '約150 m(コプラテス谷)'],
      ['伸びる時期', '暖かい季節'],
    ],
    text: '暖かい季節になると、岩の多い急な斜面を下へ伸びていく筋です。成り立ちには諸説あり、近年は、水をほとんど使わずに砂や塵が流れたとする説が続いています。',
    note: 'この画面では、季節によらずいつも見え、色も実際より濃くしています。',
    sources: [['Dundas ほか 2021', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9285055/']],
  },
  網目状の尾根: {
    figures: [
      ['尾根の幅', '約5 m'],
      ['網目の大きさ', '10〜20 m'],
      ['くぼみの深さ', '1〜2 m'],
    ],
    text: '地下水が運んだ鉱物で、岩の割れ目のまわりが固まり、ほかの所が削られて残った尾根だと考えられています。探査車キュリオシティが、2025年から調べています。',
    note: '実際にあるのは、マリネリス峡谷ではなく、ゲール・クレーターです。',
    sources: [['Siebach ほか 2026', 'https://www.hou.usra.edu/meetings/lpsc2026/pdf/1716.pdf']],
  },

  東京: {
    figures: [
      ['23区の広さ', '627.5 km²'],
      ['23区の人口', '約998万人'],
      ['満潮の海より低い土地', '23区の約2割'],
    ],
    text: '西側は標高8〜50 mほどの台地、東側は8 m以下の低い土地です。海に近い「ゼロメートル地帯」には約150万人が暮らし、堤防と水門で水を防いでいます。',
    note: '建物の形と位置は地図のとおりです。高さや外壁には推定が混じり、遠くの郊外は架空です。',
    sources: [['東京都の統計', 'https://www.toukei.metro.tokyo.lg.jp/kurasi/2026/ku26-23.htm'], ['東京都港湾局', 'https://www.kouwan.metro.tokyo.lg.jp/inquiry/madoguchi/kensetsu-jimusyo/umetatekankyo']],
  },
  東京タワー: {
    figures: [
      ['高さ', '333 m'],
      ['開業', '1958年12月23日'],
      ['展望台', '150 mと250 m'],
    ],
    text: '約1年半で建てられ、できたときはパリのエッフェル塔を抜いて、世界一高い自立した鉄塔でした。朱色に近いオレンジと白の2色で、およそ7年ごとに塗り直しています。',
    sources: [['東京タワー', 'https://www.tokyotower.co.jp/plan/towerpedia/']],
  },
  東京スカイツリー: {
    figures: [
      ['高さ', '634 m'],
      ['開業', '2012年5月22日'],
      ['展望台', '350 mと450 m'],
    ],
    text: '自立した電波塔として世界一の高さです。足もとは1辺が約68 mの三角形で、上へ行くにつれて円に変わります。高さの634は、この地方の昔の国の名「むさし」に合わせた数です。',
    sources: [['東京スカイツリー', 'https://www.tokyo-skytree.jp/about/outline/']],
  },
  皇居と東京駅: {
    figures: [
      ['堀の水面', '12の堀で約37 ha'],
      ['駅舎の長さ', '約335 m'],
      ['駅舎の完成', '1914年'],
    ],
    text: '皇居は江戸城の跡です。約60 mあったとされる天守は1657年の火事で焼け、建て直されませんでした。東京駅の駅舎は、空襲で失った丸屋根と3階を2012年に取り戻しました。',
    sources: [['環境省', 'https://www.env.go.jp/garden/kokyogaien/1_intro/outline.html'], ['鹿島建設', 'https://www.kajima.co.jp/news/digest/dec_2012/feature/topics5/index-j.html']],
  },
  渋谷: {
    figures: [
      ['谷の深さ', '約20 m'],
      ['交差点を渡る人', '1回に最大約3,000人'],
      ['駅の上のビル', '229 m'],
    ],
    text: '名前のとおり、谷にある街です。渋谷川は1960年代に大部分がふたをされ、駅の下には大雨を約4,000 m³ためる水槽があります。駅前の交差点は、1973年からどの向きにも渡れるようになりました。',
    note: '広告の画面は、色の模様だけを描いています。',
    sources: [['渋谷区', 'https://www.city.shibuya.tokyo.jp/contents/kusei/shibuya-data/articles/article03.html'], ['渋谷センター商店街', 'https://center-gai.jp/about/data/']],
  },
  西新宿: {
    figures: [
      ['都庁の高さ', '243 m'],
      ['都庁の完成', '1991年'],
      ['もとの浄水場', '約34 ha'],
    ],
    text: '1965年まで、東京に水道の水を送る淀橋浄水場がありました。その区画が、今も碁盤の目の道に残っています。道より低い所から建つビルが多いのは、水をためる池の底に建てたためです。',
    sources: [['新宿区の観光案内', 'https://bunkakanko-annai.city.shinjuku.lg.jp/shosai3/?id=I908'], ['東京都', 'https://www.english.metro.tokyo.lg.jp/w/000-101-000543']],
  },
  レインボーブリッジ: {
    figures: [
      ['橋の長さ', '798 m'],
      ['塔の高さ', '海面から126 m'],
      ['開通', '1993年8月26日'],
    ],
    text: '2本の塔の間は570 mあります。羽田空港が近いので、塔の高さは抑えられました。芝浦側の道は、橋の高さまで上る長さをとるために、直径270 mの輪を描いています。',
    sources: [['首都高速道路', 'https://www.shutoko.jp/fun/lightup/rainbowbridge/overview/']],
  },

  ニューヨーク: {
    figures: [
      ['陸地の広さ', '約778 km²'],
      ['人口', '約880万人'],
      ['マンハッタンの人口', '約169万人'],
    ],
    text: 'マンハッタンの碁盤の目の道は、1811年の計画から生まれました。155本の通りと12本の大通りを引き、通りと通りの間は、どこも約61 mにそろえています。',
    note: '建物の形と位置は地図のとおりです。外壁には推定が混じり、遠くの郊外は架空です。',
    sources: [['米国国勢調査局', 'https://www.census.gov/quickfacts/newyorkcitynewyork'], ['ニューヨーク市博物館', 'https://thegreatestgrid.mcny.org/greatest-grid/making-the-plan']],
  },
  自由の女神: {
    figures: [
      ['地面からの高さ', '約93 m'],
      ['像だけの高さ', '約46 m'],
      ['除幕', '1886年10月28日'],
    ],
    text: '厚さ約2.4 mmの銅の板でできています。はじめは銅の茶色でしたが、空気に触れて変わり、1906年までに今の緑色になりました。台座の下の星の形は、11の角を持つ古い砦です。',
    sources: [['米国国立公園局', 'https://www.nps.gov/stli/learn/statue-of-liberty-facts.htm']],
  },
  'ロウアー・マンハッタン': {
    figures: [
      ['最も高いビル', '541 m'],
      ['そのビルの開業', '2014年11月3日'],
      ['西の岸の埋め立て地', '約37 ha'],
    ],
    text: 'ワン・ワールド・トレード・センターは、西半球で最も高いビルです。高さの1,776フィートは、米国が独立した年に合わせています。西の岸の街は、前の世界貿易センターの基礎を掘った土などで埋め立てました。',
    sources: [['CTBUH', 'https://www.ctbuh.org/history/one-world-trade-center-height'], ['バッテリー・パーク市公社', 'https://bpca.ny.gov/timeline/bpca-is-created/']],
  },
  ブルックリン橋: {
    figures: [
      ['2本の塔の間', '約486 m'],
      ['塔の高さ', '約84 m'],
      ['開通', '1883年5月24日'],
    ],
    text: '開通したときは世界で最も長いつり橋で、亜鉛でおおった鋼の針金を初めて使いました。主任技師が病気で現場に出られなくなると、妻のエミリー・ローブリングが工事を取り仕切りました。',
    sources: [['ニューヨーク市', 'https://www.nyc.gov/html/dot/html/infrastructure/brooklyn-bridge.shtml'], ['米国土木学会', 'https://www.asce.org/about-civil-engineering/history-and-heritage/historic-landmarks/brooklyn-bridge']],
  },
  'エンパイア・ステート・ビル': {
    figures: [
      ['高さ', '約381 m'],
      ['アンテナの先まで', '約443 m'],
      ['開業', '1931年5月1日'],
    ],
    text: '1年と45日で建てられ、およそ40年の間、世界一高い建物でした。雷が年に約25回落ちます。頂上は飛行船をつなぐ柱として計画されましたが、実用にはなりませんでした。',
    sources: [['エンパイア・ステート・ビル', 'https://www.esbnyc.com/about/facts-figures']],
  },
  タイムズスクエア: {
    figures: [
      ['名前がついた年', '1904年'],
      ['歩く人', '1日に約22万人'],
      ['年越しの球', '直径約3.8 m'],
    ],
    text: '大みそかに光る球が降りる催しは、1907年に始まりました。このあたりの建物は、光る看板をつけて、日没から午前1時まで消さないように、市の規則で決められています。',
    note: '広告の画面は、色の模様だけを描いています。',
    sources: [['タイムズスクエア・アライアンス', 'https://www.timessquarenyc.org/times-square-alliance/history'], ['市の規則', 'https://zr.planning.nyc.gov/article-viii/chapter-1/81-732']],
  },
  セントラルパーク: {
    figures: [
      ['広さ', '約3.4 km²'],
      ['木の数', '18,000本以上'],
      ['造った時期', '1858〜1873年'],
    ],
    text: '自然の森のように見えますが、すべて人の手で造られました。動かした石と土は、約380万 m³にもなります。この場所にあったセネカ・ビレッジの225人は、公園のために立ち退かされました。',
    sources: [['セントラルパーク・コンサーバンシー', 'https://www.centralparknyc.org/park-history']],
  },

  パリ: {
    figures: [
      ['広さ', '105.4 km²'],
      ['人口', '約210万人'],
      ['建てられる高さ', '最大37 m'],
    ],
    text: '屋根の高さがそろって見えるのは、道の幅に合わせて建物の高さを決めてきたためです。19世紀には、知事のオスマンが古い街を切り開き、まっすぐな大通りを何本も通しました。',
    note: '建物の形と位置は地図のとおりです。高さや外壁には推定が混じり、遠くの郊外は架空です。',
    sources: [['フランス国立統計経済研究所', 'https://www.insee.fr/fr/statistiques/1405599?geo=COM-75056'], ['パリ市', 'https://www.paris.fr/pages/haussmann-l-homme-qui-a-transforme-paris-23091']],
  },
  エッフェル塔: {
    figures: [
      ['高さ', '330 m'],
      ['鉄の骨組みの重さ', '7,300 t'],
      ['鉄の部品', '18,038個'],
    ],
    text: '2年2か月と5日で建てられ、1889年に開きました。日の当たる側の鉄が伸びて少し曲がるので、塔の先は、1日のうちに直径約15 cmの輪を描くように動きます。',
    sources: [['エッフェル塔', 'https://www.toureiffel.paris/fr/le-monument/chiffres-cle']],
  },
  凱旋門: {
    figures: [
      ['高さ', '約50 m'],
      ['幅', '約45 m'],
      ['完成', '1836年7月29日'],
    ],
    text: 'ナポレオンの命令で1806年に建て始め、完成まで30年かかりました。12本の大通りがここに集まり、空から見ると星の形になります。下の無名戦士の墓では、1923年から毎夕、火がともし直されています。',
    sources: [['凱旋門', 'https://www.paris-arc-de-triomphe.fr/en/discover/history-of-the-arc-de-triomphe']],
  },
  ルーヴル宮: {
    figures: [
      ['床の広さ', '約24.4万 m²'],
      ['ピラミッドの高さ', '約21.6 m'],
      ['ガラスの数', '673枚'],
    ],
    text: '1190年に建て始めた砦が、王の宮殿を経て、美術館になりました。中庭のガラスのピラミッドは1989年にできた入り口で、エジプトのギザの大ピラミッドと同じ比率の形です。',
    sources: [['ルーヴル美術館', 'https://presse.louvre.fr/le-musee-du-louvre-en-bref/?lang=fr']],
  },
  ノートルダム大聖堂: {
    figures: [
      ['尖塔の先まで', '96 m'],
      ['正面の2つの塔', '69 m'],
      ['長さ', '約128 m'],
    ],
    text: '2019年4月の火事で屋根と尖塔を失い、2024年12月に再び開きました。尖塔は19世紀の形のとおりに造り直され、そのまわりの骨組みと合わせて、約1,000本のオークの木が使われました。',
    sources: [['ノートルダム大聖堂', 'https://www.notredamedeparis.fr/en/understand/architecture/the-spire/']],
  },
  モンマルトルの丘: {
    figures: [
      ['丘の高さ', '標高130 m'],
      ['寺院の高さ', '83 m'],
      ['寺院を支える穴', '83本、深さ33 m'],
    ],
    text: '頂上の白い建物は、サクレ・クール寺院です。雨に当たると白くなる石で建てたので、今も白く見えます。この丘では、しっくいの材料になる石こうが掘られていました。',
    sources: [['パリ市', 'https://www.paris.fr/pages/le-sacre-coeur-de-montmartre-qui-fete-ses-150-ans-n-a-pas-pris-une-ride-30567']],
  },
  アンヴァリッド: {
    figures: [
      ['ドームの高さ', '107 m'],
      ['ドームの金ぱく', '55万枚、12.6 kg'],
      ['創立', '1670年'],
    ],
    text: '傷ついた兵士や年老いた兵士のために、ルイ14世が建てました。金色のドームは、エッフェル塔ができるまでパリで最も高い建物でした。ドームの下に、ナポレオンの墓があります。',
    sources: [['軍事博物館', 'https://www.musee-armee.fr/fileadmin/user_upload/Ressources_pedagogiques/2025/DossierPedagogique_Hotel_des_invalides_BATVF.pdf']],
  },
};
