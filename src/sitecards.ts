import type { Card } from './cards';

// 実際の地形に降りる場所(FR-74)と、巨大惑星の大気に降りる場所(FR-76)の解説カード。場所や見どころの名前で引く。
// 数値の根拠は docs/06_planets.md に、大気のものは docs/05_atmosphere.md にまとめてある。
// 「この地図」と書いた値は、アプリの標高のデータから読んだもので、画面でも同じ値を読める

const HEIGHTS = ['標高の地図(USGS)', 'https://astrogeology.usgs.gov/search'] as const;
const RED_SPOT = ['大赤斑の雲の研究(2018年)', 'https://arxiv.org/pdf/1808.01402'] as const;
const PROBE = ['土星の探査の提案(2014年)', 'https://arxiv.org/pdf/1404.4811'] as const;
const SATURN_POLE = ['土星の北極の雲の研究(2021年)', 'https://arxiv.org/pdf/2108.00322'] as const;
const URANUS = ['天王星の大気の研究(2021年)', 'https://arxiv.org/pdf/2105.06377'] as const;
const HAZY = ['もやの研究(2022年)', 'https://arxiv.org/pdf/2201.04516'] as const;
const ICE_GIANTS = ['天王星と海王星の風の研究(2020年)', 'https://arxiv.org/pdf/1907.02901'] as const;
const IMAGINED = '雲の形と厚さは、想像です。';

export const SITE_CARDS: Readonly<Record<string, Card | undefined>> = {
  // ---- 火星 ----
  'ジェゼロ・クレーター': {
    figures: [
      ['直径', '約48 km'],
      ['湖があった時期', '35億年以上前'],
      ['湖の大きさ', '最大で幅35 km、深さ30 m'],
    ],
    text: '大昔に川が流れ込み、湖になっていたクレーターです。西の縁には、川が運んだ土が扇の形に積もった、三角州があります。生き物の跡が残っているかもしれない所として、探査車パーシビアランスの着陸地に選ばれました。',
    sources: [
      ['NASA/JPL', 'https://www.jpl.nasa.gov/news/nasas-perseverance-rover-deciphers-ancient-history-of-martian-lake'],
      ['NASA', 'https://science.nasa.gov/mission/mars-2020-perseverance/'],
    ],
  },
  パーシビアランスの着陸地点: {
    figures: [
      ['着陸した日', '2021年2月18日'],
      ['標高', '約−2,570 m(この地図)'],
    ],
    text: '大昔の湖の底に、探査車パーシビアランスが降りた所です。SF作家のオクティヴィア・E・バトラーの名前が付けられました。北西に見える崖が、三角州の端です。',
    note: '写真は着陸の前に写されたものなので、探査車は写っていません。',
    sources: [['NASA', 'https://science.nasa.gov/photojournal/welcome-to-octavia-e-butler-landing/']],
  },
  'ベルバ・クレーター': {
    figures: [
      ['直径', '約0.9 km'],
      ['探査車が写した日', '2023年4月22日'],
    ],
    text: '三角州ができたあとに、隕石が落ちた跡です。探査車が縁から写した152枚の写真には、急に傾いた高さ約20 mの地層が見えます。湖へ流れ込む川が残した、砂の州だったのかもしれません。',
    sources: [
      ['NASA/JPL', 'https://www.jpl.nasa.gov/news/nasas-perseverance-rover-captures-view-of-mars-belva-crater'],
      ['NASA/JPL(写真の説明)', 'https://www.jpl.nasa.gov/images/pia25889-perseverance-takes-in-view-at-belva-crater/'],
    ],
  },
  ネレトバ谷: {
    figures: [
      ['川の幅', '約400 m'],
      ['試料を採った年', '2024年'],
      ['見つかった鉱物', '藍鉄鉱、グリグ鉱'],
    ],
    text: 'ジェゼロの湖へ水を運んだ川の跡です。ここの岩から採った試料には、生き物がいた跡かもしれない、斑点の模様と鉱物がありました。生き物がいなくてもできることがあるので、答えはまだ出ていません。',
    sources: [['NASA/JPL', 'https://www.jpl.nasa.gov/news/nasa-says-mars-rover-discovered-potential-biosignature-last-year/']],
  },
  ジェゼロ山: {
    figures: [
      ['まわりからの高さ', '約2 km'],
      ['正体', '火山らしい'],
    ],
    text: 'クレーターの南東の縁にある山です。形などの特徴から、火山らしいと2025年に報告されました。パーシビアランスが集めた石を地球で調べられれば、いつ噴火したのかが分かるかもしれません。',
    sources: [['ジョージア工科大学', 'https://eas.gatech.edu/news/05/volcano-hidden-plain-sight-could-help-date-mars-and-its-habitability']],
  },

  プリバ谷: {
    figures: [
      ['水があふれた回数', '少なくとも4回'],
      ['名前のもと', 'ボスニア・ヘルツェゴビナの川'],
    ],
    text: 'ジェゼロの湖からあふれた水が、東の縁を破って流れ出た跡です。谷の削られ方を調べた研究によると、水はいつも流れていたのではなく、湖があふれるたびに、短い洪水が谷を深くしていったようです。',
    sources: [['Villette ほか 2025', 'https://doi.org/10.1029/2024JE008862']],
  },

  'ゲール・クレーター': {
    figures: [
      ['直径', '154 km'],
      ['中央の山', '床から約5.5 km'],
    ],
    text: '中央に、地層の積み重なったシャープ山がそびえています。下の層ほど古いので、登りながら調べると、火星の環境がどう変わってきたかを順に読めます。探査車キュリオシティが、2012年から調べています。',
    sources: [['NASA/JPL', 'https://www.jpl.nasa.gov/images/pia15292-mount-sharp-inside-gale-crater-mars/']],
  },
  キュリオシティの着陸地点: {
    figures: [
      ['着陸した日', '2012年8月6日(世界時)'],
      ['標高', '約−4,490 m(この地図)'],
    ],
    text: '探査車キュリオシティが降りた所で、SF作家のレイ・ブラッドベリの名前が付けられました。近くの岩には、水に流されて角が取れた、丸い小石が詰まっていました。昔、ここを川が流れていた証拠です。',
    sources: [['NASA/JPL', 'https://www.jpl.nasa.gov/news/nasa-rover-finds-old-streambed-on-martian-surface/']],
  },
  シャープ山: {
    figures: [
      ['床からの高さ', '約5.5 km'],
      ['正式な名前', 'アイオリス山'],
      ['頂上の標高', '約800 m(この地図)'],
    ],
    text: 'クレーターに厚く積もった地層が、削られて残った山だと考えられています。層の1枚1枚が、積もったときの環境の記録です。歴史の本を、1ページずつ重ねたような山です。',
    sources: [['NASA/JPL', 'https://www.jpl.nasa.gov/images/pia15292-mount-sharp-inside-gale-crater-mars/'], HEIGHTS],
  },
  ゲディズ谷: {
    figures: [
      ['見つかった日', '2024年5月30日'],
      ['見つかった物', '純粋な硫黄の結晶'],
    ],
    text: 'シャープ山の斜面を下る谷です。探査車が踏んで割れた石の中から、黄色い硫黄の結晶が現れました。ほかの物と混じっていない硫黄は、火星では初めてです。なぜここにあるのかは、分かっていません。',
    sources: [['NASA/JPL', 'https://www.jpl.nasa.gov/news/nasas-curiosity-rover-discovers-a-surprise-in-a-martian-rock/']],
  },
  ピース谷: {
    figures: [
      ['正体', '大昔の川の跡'],
      ['行き着く先', 'キュリオシティの着陸地点の近く'],
    ],
    text: 'クレーターの北の縁から流れ下った、川の跡です。運ばれた土砂は、谷の出口で扇の形に広がって積もりました。キュリオシティが見つけた丸い小石も、このような流れが運んだと考えられています。',
    sources: [
      ['NASA/JPL', 'https://www.jpl.nasa.gov/news/nasa-rover-finds-old-streambed-on-martian-surface/'],
      ['NASA', 'https://science.nasa.gov/photojournal/curiositys-chemcam-views-ancient-river-channel-peace-vallis'],
    ],
  },

  コプラテス谷: {
    figures: [
      ['幅', '60〜100 km'],
      ['深さ', 'まわりの平原から8〜9 km'],
    ],
    text: '太陽系で最も大きい峡谷、マリネリス峡谷の一部です。でき方は、まだはっきりしていません。近くの巨大な火山地帯が盛り上がったときに、地面が引っ張られて割れたという説などがあります。',
    sources: [['ESA', 'https://www.esa.int/Science_Exploration/Space_Science/Mars_Express/Coprates_Chasma_and_Coprates_Catena']],
  },
  谷の北の崖: {
    figures: [
      ['高さ', '約10 km(この地図)'],
      ['谷底から崖の上まで', '約45 km(この地図)'],
    ],
    text: '谷底から崖の上までの高さは、エベレストの標高を超えます。崖には、突き出た岩の尾根と溝が並び、その下に、削られて落ちた土が扇の形に積もっています。急な崖が何度も崩れた、地すべりの跡もあります。',
    sources: [
      ['NASA/JPL', 'https://www.jpl.nasa.gov/images/pia17730-eastern-valles-marineris-bedrock-stratigraphy-and-falling-dunes/'],
      ['HiRISE', 'https://hirise.lpl.arizona.edu/ESP_089701_1660'],
      HEIGHTS,
    ],
  },
  谷底: {
    figures: [
      ['標高', '約−5,100 m(この地図)'],
      ['小さな丘の数', '約130個'],
      ['丘のできた時期', '約2億〜4億年前'],
    ],
    text: '谷底の北寄りには、火山らしい、円錐形の小さな丘が集まっています。峡谷ができてからずっとあとに、溶岩が噴き出したことになります。泥が噴き出した跡だという説もあります。',
    note: '丘は、標高のデータには細かすぎて、写真の陰影だけが見えます。',
    sources: [
      ['DLR', 'https://www.dlr.de/en/latest/news/2017/20170712_recent-volcanic-activity-and-hydrothermal-minerals-on-mars_23217'],
      ['Brož ほか 2017', 'https://ui.adsabs.harvard.edu/abs/2017E&PSL.473..122B'],
    ],
  },
  コプラテス連山: {
    figures: [
      ['標高', '約4,660 m(この地図)'],
      ['谷底との差', '約9.8 km(この地図)'],
    ],
    text: '峡谷の中を東西に走る、長い山並みです。北には深いコプラテス谷が、南には、コプラテス・カテナの浅いくぼみの列があります。地図を「標高」に切り替えると、その違いがよく分かります。',
    sources: [HEIGHTS],
  },
  'コプラテス・カテナ': {
    figures: [
      ['くぼみの深さ', '2,500〜3,000 m'],
    ],
    text: '「カテナ」は、くぼみの列という意味です。地面が引き伸ばされたり、地下の水や氷がなくなったりして、上の地面が崩れ落ちてできたと考えられています。北のコプラテス谷に平行に並び、深さはその半分もありません。',
    sources: [['ESA', 'https://www.esa.int/Science_Exploration/Space_Science/Mars_Express/Coprates_Catena_s_collapsed_structures']],
  },

  オリンポス山: {
    figures: [
      ['高さ', '約22 km'],
      ['幅', '約600 km'],
      ['ふもとの崖', '最大で高さ8 km'],
    ],
    text: '太陽系でいちばん高い火山です。溶岩が何度も流れて、盾を伏せたような、なだらかな形になりました。頂上まで降りると、気圧計は0.7〜0.9 hPaを指します。火星の平均の、およそ8分の1です。',
    sources: [
      ['ESA', 'https://www.esa.int/Science_Exploration/Space_Science/Mars_Express/Olympus_Mons_-_the_caldera_in_close-up'],
      ['USGS', 'https://pubs.usgs.gov/sim/3470/sim3470_pamphlet.pdf'],
    ],
  },
  山頂の火口: {
    figures: [
      ['大きさ', '約65×80 km'],
      ['深さ', '約3 km'],
    ],
    text: '溶岩が出なくなったあと、空になった地下のマグマだまりへ、上の地面が落ち込んでできました(カルデラ)。丸いくぼみがいくつも重なっているので、噴火と陥没が、場所を変えながら何度も起きたと分かります。',
    sources: [['ESA', 'https://www.esa.int/Science_Exploration/Space_Science/Mars_Express/Olympus_Mons_-_the_caldera_in_close-up']],
  },
  火星でいちばん高い所: {
    figures: [
      ['標高', '約21,240 m(この地図)'],
      ['エベレストの標高と比べて', '約2.4倍'],
    ],
    text: '山頂の火口の、南の縁にあります。海のない火星では、重力から決めた基準の面を0 mとします。探査機マーズ・グローバル・サーベイヤーは、レーザーの光が往復する時間から、火星全体の高さを測りました。',
    sources: [HEIGHTS],
  },
  'パンボチェ・クレーター': {
    figures: [
      ['直径', '約10 km'],
      ['深さ', '約1 km(この地図)'],
    ],
    text: 'とても新しい、隕石の落ちた跡です。空気の薄い高い所にあり、地下に水や氷も少ないので、火星のほかのクレーターより、月の新しいクレーターに似た姿をしています。',
    sources: [['USGS', 'https://pubs.usgs.gov/sim/3470/sim3470_pamphlet.pdf'], HEIGHTS],
  },
  'カルゾク・クレーター': {
    figures: [
      ['直径', '15.6 km'],
      ['深さ', '約1 km(この地図)'],
    ],
    text: 'オリンポス山の斜面にある、2つの大きなクレーターの1つです。もう1つは、パンボチェ・クレーターです。クレーターの数は、地面の古さの目安になります。少ないほど、新しい溶岩に覆われた所です。',
    sources: [['NASA/JPL', 'https://www.jpl.nasa.gov/images/karzok-crater-olympus-mons'], HEIGHTS],
  },

  // ---- 月 ----
  'タウルス・リットロウ谷': {
    figures: [
      ['着陸した日', '1972年12月11日(世界時)'],
      ['月面車で走った長さ', '約36 km'],
      ['谷底から山の頂上まで', '2 km以上(この地図)'],
    ],
    text: 'アポロ計画で、最後に人が降りた谷です。船長のユージン・サーナンと、地質学者のハリソン・シュミットが、3日間にわたって調べました。',
    note: '写真は、月を回る探査機が写したものです。日ざしの向きと影は、写真のままです。',
    sources: [['NASA', 'https://www.nasa.gov/feature/50-years-ago-apollo-17-lands-at-taurus-littrow'], HEIGHTS],
  },
  アポロ17号の着陸地点: {
    figures: [
      ['位置', '北緯20.19°、東経30.77°'],
      ['標高', '約−2,630 m(この地図)'],
    ],
    text: '白く光る点は、月に残された着陸船の下半分で、そばの黒い所はその影です。まわりへ延びる細い筋は、月面車が走った跡です。月には風も雨もないので、50年以上たっても残っています。',
    sources: [['NASA', 'https://science.nasa.gov/image-article/apod-2011-september-8-apollo-17-site-a-sharper-view/'], HEIGHTS],
  },
  'ショーティ・クレーター': {
    figures: [
      ['直径', '110 m'],
      ['深さ', '14 m'],
    ],
    text: '縁で、シュミットがオレンジ色の土を見つけました。大昔の噴火で、しぶきになって噴き上がった溶岩が固まった、小さなガラスの粒です。',
    sources: [['LROC', 'https://www.lroc.im-ldi.com/images/417']],
  },
  南の山塊: {
    figures: [
      ['谷底からの高さ', '約2.4 km(この地図)'],
      ['地すべりの長さ', '約5 km'],
    ],
    text: 'ふもとに明るい土が広がっているのは、斜面が崩れ落ちた跡です。約1億年前、2,200 km以上離れたティコ・クレーターができたときに、飛んできた岩が当たって崩れたという説があり、今も議論が続いています。',
    sources: [
      ['NASA', 'https://www.nasa.gov/history/alsj/a17/a17TychoSouthMassifNansenLtMantle.html'],
      ['ロンドン自然史博物館', 'https://www.nhm.ac.uk/discover/news/2025/august/apollo-moon-sample-reveals-extraterrestrial-landslide.html'],
      HEIGHTS,
    ],
  },
  北の山塊: {
    figures: [
      ['谷底からの高さ', '約2.1 km(この地図)'],
      ['岩の転がった跡', '約980 m'],
    ],
    text: 'ふもとの斜面には、上から転がり落ちて5つに割れた、大きな岩があります。サーナンとシュミットは、この岩を調べて、山をつくっている古い岩のかけらを持ち帰りました。',
    sources: [
      ['LROC', 'https://www.lroc.im-ldi.com/images/759'],
      ['NASA', 'https://nasa.gov/wp-content/uploads/static/history/alsj/a17/a17.sta6.html'],
      HEIGHTS,
    ],
  },
  'リー・リンカーン断崖': {
    figures: [
      ['高さ', '約80 m'],
      ['正体', '逆断層'],
    ],
    text: '谷の西を南北に横切る、低い崖です。月は、中が冷えるにつれて少しずつ縮んでいます。地面が横から押されて割れ、片側が乗り上げてできました。アポロ17号の月面車は、ここをジグザグに登りました。',
    sources: [
      ['NASA', 'https://www.nasa.gov/press-release/goddard/2019/moonquakes'],
      ['NASA(1972年の写真)', 'https://nssdc.gsfc.nasa.gov/imgcat/html/object_page/a17_h_137_20990.html'],
    ],
  },

  ハドレー谷: {
    figures: [
      ['着陸した日', '1971年7月30日'],
      ['月面車で走った長さ', '約28 km'],
    ],
    text: '高い山と、曲がりくねった深い溝にはさまれた平原です。アポロ15号のデイヴィッド・スコットとジェームズ・アーウィンが降り、初めて月面車を使いました。',
    note: '写真は、日本の探査機「かぐや」が写したものです。日ざしの向きと影は、写真のままです。',
    sources: [['NASA', 'https://www.nasa.gov/missions/apollo/apollo-15-mission-details/']],
  },
  アポロ15号の着陸地点: {
    figures: [
      ['位置', '北緯26.13°、東経3.63°'],
      ['標高', '約−1,930 m(この地図)'],
      ['持ち帰った石と砂', '約77 kg'],
    ],
    text: '溝の縁から約2 kmの、平らな所です。2人は3回外に出て、溝の縁や、南のハドレー・デルタ山のふもとまで月面車で行きました。',
    note: 'ここの写真は1画素が約10 mなので、着陸船の跡は見えません。',
    sources: [['NASA', 'https://www.nasa.gov/missions/apollo/apollo-15-mission-details/'], HEIGHTS],
  },
  ハドレー谷の溝: {
    figures: [
      ['長さ', '120 km以上'],
      ['幅', '最大約1.5 km'],
      ['深さ', '300 mを超える所がある'],
    ],
    text: '30億年あまり前に、溶岩が流れた跡だと考えられています。流れの表面が固まって溶岩のトンネルになり、あとから天井が落ちた所もあると見られます。',
    sources: [
      ['ESA', 'https://www.esa.int/ESA_Multimedia/Images/2005/07/Hadley_Rille_on_the_Moon_seen_by_SMART-1'],
      ['Greeley・Spudis 1985', 'https://ntrs.nasa.gov/citations/19860013045'],
    ],
  },
  ハドレー山: {
    figures: [
      ['頂上の標高', '約2,170 m(この地図)'],
      ['平原からの高さ', '約4.1 km(この地図)'],
    ],
    text: 'アペニン山脈の山の1つです。アペニン山脈は、「雨の海」の南東の縁に、弓の形に連なっています。「雨の海」をつくった巨大な衝突で、地面が割れて押し上げられたと考えられています。',
    sources: [['NASA', 'https://nasa.gov/wp-content/uploads/static/history/alsj/a15/a15apennine-front.html'], HEIGHTS],
  },
  'ハドレー・デルタ山': {
    figures: [
      ['平原からの高さ', '約3.5 km'],
      ['見つかった石の古さ', '約40億年'],
    ],
    text: 'ふもとの小さなクレーターで、アポロ15号の2人が「創世記の石」と呼ばれる白っぽい石を拾いました。月ができて間もないころの地殻の、かけらです。',
    sources: [
      ['NASA', 'https://science.nasa.gov/moon/genesis-rock/'],
      ['NASA(ルナ・オービターの写真)', 'https://nssdc.gsfc.nasa.gov/imgcat/html/ency_captions/lo5_h105_3.html'],
    ],
  },

  'ティコ・クレーター': {
    figures: [
      ['直径', '約85 km'],
      ['できた時期', '約1億1,000万年前'],
      ['縁から床まで', '約4.7 km'],
    ],
    text: '月ではとても新しい、大きなクレーターです。まだあまり傷んでいないので、衝突でどんな形ができるかがよく分かります。飛び散った明るい土は、光の筋になって遠くまで延び、満月のころには地球からも見えます。',
    sources: [
      ['NASA', 'https://science.nasa.gov/resource/tycho-craters-central-peak-on-the-moon'],
      ['LROC', 'https://www.lroc.im-ldi.com/images/384'],
    ],
  },
  ティコの中央丘: {
    figures: [
      ['床からの高さ', '約2 km'],
      ['頂上の近くの岩', '幅約120 m'],
    ],
    text: '大きな衝突では、へこんだ地面がはね返って、中央に山ができます。頂上の近くには、ビルほどもある岩があります。衝突で真上に噴き上がった溶けた岩が、できたばかりの山に落ちて固まったと見られる所もあります。',
    sources: [
      ['NASA', 'https://science.nasa.gov/resource/tycho-craters-central-peak-on-the-moon'],
      ['LROC', 'https://www.lroc.im-ldi.com/images/384'],
    ],
  },
  溶けた岩の床: {
    figures: [
      ['標高', '約−3,480 m(この地図)'],
    ],
    text: '衝突の熱で溶けた岩が、砕けた岩と混じり合ってたまった床です。冷えて縮むときに割れたらしいくぼみや、ねばりけのある流れの跡、盛り上がった所があります。どうしてできたのか、まだ分からないものもあります。',
    sources: [['NASA(LROの写真)', 'https://science.nasa.gov/photojournal/impact-melt-features-in-tycho-craters-floor'], HEIGHTS],
  },
  ティコの北の縁: {
    figures: [
      ['縁の標高', '約1,200 m(この地図、平均)'],
      ['床との差', '約4.5 km(この地図、平均)'],
    ],
    text: '内側の壁は、階段のような段になっています。衝突で深くえぐられた穴は、急な壁を支えきれません。大きな地面のかたまりが、次々に中へ滑り落ちて、段になりました。',
    sources: [['LROC', 'https://www.lroc.im-ldi.com/images/954'], HEIGHTS],
  },
  サーベイヤー7号の着陸地点: {
    figures: [
      ['着陸した日', '1968年1月10日'],
      ['写した写真', '21,000枚以上'],
    ],
    text: 'アポロの前に送られた、無人の着陸機の最後の1機です。ティコから飛び散った岩の上に降りて、土の成分を測りました。月の明るい高地は、暗い海より鉄が少ないと分かりました。',
    sources: [
      ['NASA', 'https://science.nasa.gov/mission/surveyor-7'],
      ['USGS', 'https://www.usgs.gov/publications/implications-surveyor-7-results'],
    ],
  },

  月の南極: {
    figures: [
      ['日ざし', '地平線すれすれから差す'],
      ['水の氷', '日かげの底で見つかっている'],
    ],
    text: '太陽がいつも地平線の近くにあるので、影がとても長くなります。クレーターの底には、日がまったく当たらない所があり、水の氷が見つかっています。人が次に月へ降りる場所の、候補が集まっています。',
    note: '写真はほとんどが影になるので、ここでは、日の当たり方を標高から計算して描いています。',
    sources: [
      ['NASA(月の水)', 'https://science.nasa.gov/moon/moon-water-and-ices/'],
      ['NASA(着陸の候補地)', 'https://science.nasa.gov/svs/artemis-iii-landing-region-candidates/'],
    ],
  },
  月の南極点: {
    figures: [
      ['太陽の高さ', '地平線から上下1.5°以内'],
      ['標高', '約1,290 m(この地図)'],
    ],
    text: '月の自転の軸が通る所です。太陽は地平線のすぐ近くを、約1か月かけてひと回りします。地球も地平線の近くにあり、約1か月の周期で、昇ったり沈んだりします。',
    sources: [
      ['NASA', 'https://science.nasa.gov/svs/earth-and-sun-from-the-moons-south-pole/'],
      ['LROC', 'https://www.lroc.im-ldi.com/images/1247'],
      HEIGHTS,
    ],
  },
  'シャクルトン・クレーター': {
    figures: [
      ['直径', '21 km'],
      ['深さ', '約4.2 km'],
    ],
    text: '南極点のすぐそばにあります。底には日がまったく当たらず、いつも冷えきっています。一方、縁の高い所には、ほとんどいつも日が当たっている場所があります。',
    sources: [
      ['NASA', 'https://science.nasa.gov/svs/visualizing-shackleton-crater/'],
      ['Zuber ほか 2012', 'https://ntrs.nasa.gov/api/citations/20120009640/downloads/20120009640.pdf'],
    ],
  },
  日のよく当たる尾根: {
    figures: [
      ['長さ', '約14 km'],
      ['日が当たる割合', '1年の約56%(ある1か所)'],
    ],
    text: 'シャクルトンと、となりのドゥ・ジェルラッシュ・クレーターをつなぐ尾根です。高い所にあって日がよく当たるので、太陽電池で電気をつくれます。人が月の南極へ降りる計画の、候補地の1つです。',
    sources: [
      ['LROC', 'https://www.lroc.im-ldi.com/images/1247'],
      ['日照の研究(2021年)', 'https://ntrs.nasa.gov/citations/20210026296'],
      ['NASA(着陸の候補地)', 'https://science.nasa.gov/svs/artemis-iii-landing-region-candidates/'],
    ],
  },
  'シューメーカー・クレーター': {
    figures: [
      ['直径', '約52 km'],
      ['探査機が落ちた日', '1999年7月31日'],
    ],
    text: '水の氷を確かめるため、役目を終えた探査機ルナ・プロスペクターが、わざとぶつけられました。水蒸気は見つかりませんでした。探査機には、名前のもとになった天文学者、ユージン・シューメーカーの遺灰の一部が積まれていました。',
    sources: [
      ['NASA', 'https://science.nasa.gov/mission/lunar-prospector'],
      ['ESA', 'https://www.esa.int/Science_Exploration/Space_Science/31_July'],
    ],
  },

  // ---- 水星 ----
  カロリス盆地: {
    figures: [
      ['直径', '約1,550 km'],
      ['正体', '巨大な衝突の跡'],
    ],
    text: '太陽系でも指折りの、大きな衝突の跡です。中は、あとから流れ込んだ溶岩で平らになっています。中央からは、「パンテオン溝」という割れ目が、クモの巣のように広がっています。',
    sources: [
      ['NASA/JPL', 'https://photojournal.jpl.nasa.gov/catalog/PIA10635'],
      ['溝の研究(2010年)', 'https://ui.adsabs.harvard.edu/abs/2010Icar..209..262K/abstract'],
    ],
  },
  パンテオン溝: {
    figures: [
      ['溝の数', '200本以上'],
    ],
    text: 'カロリス盆地の中央から、放射状に広がる溝です。盆地の床が盛り上がり、引っ張られて割れたと考えられていますが、何が床を盛り上げたのかには、いくつもの説があります。',
    sources: [
      ['NASA/JPL', 'https://photojournal.jpl.nasa.gov/catalog/PIA11077'],
      ['溝の研究(2010年)', 'https://ui.adsabs.harvard.edu/abs/2010Icar..209..262K/abstract'],
    ],
  },
  'アポロドロス・クレーター': {
    figures: [
      ['直径', '約41 km'],
      ['深さ', '約1.7 km(この地図)'],
    ],
    text: 'パンテオン溝の、中心の近くにあります。この衝突が溝をつくったという説と、溝ができたあとに、たまたまここへ落ちたという説があります。',
    sources: [['NASA/JPL', 'https://photojournal.jpl.nasa.gov/catalog/PIA10635'], HEIGHTS],
  },
  'アジェ・クレーター': {
    figures: [
      ['直径', '約100 km'],
      ['深さ', '約2.5 km(この地図)'],
    ],
    text: '床が黒っぽいクレーターです。カロリス盆地を埋めた溶岩の下にあった黒い岩を、衝突が掘り出したと考えられています。クレーターは、地下に何があるかを見せてくれる、天然の穴です。',
    sources: [['NASA/JPL', 'https://photojournal.jpl.nasa.gov/catalog/PIA14238'], HEIGHTS],
  },
  縁より高い床: {
    figures: [
      ['ここの標高', '約1,800 m(この地図)'],
      ['盆地の北の縁', '−390〜−90 m(この地図)'],
    ],
    text: '衝突の跡は、ふつう中が低く、縁が高くなります。ところが、カロリス盆地の床の一部は、縁より高くなっています。盆地ができたあとも、水星の中の動きで、地面が持ち上げられたことを示しています。',
    sources: [['Zuber ほか 2012', 'https://ntrs.nasa.gov/citations/20120009942'], HEIGHTS],
  },

  ラフマニノフ盆地: {
    figures: [
      ['直径', '約290 km'],
      ['内側の環', '直径約130 km'],
    ],
    text: '縁の内側に、もう1つの山の環がある、二重の衝突の跡です。環の中の平らな所は、まわりより赤みがあって新しく、あとから溶岩が流れてできたと見られます。',
    sources: [['NASA', 'https://www.nasa.gov/missions/first-global-topographic-model-of-mercury']],
  },
  水星でいちばん低い所: {
    figures: [
      ['水星の平均の高さから', '−5.38 km'],
      ['いちばん高い所', '+4.48 km'],
    ],
    text: '水星の高低差は、10 kmほどです。地球では、エベレストの頂上からマリアナ海溝の底まで、約20 kmあります。高さは、探査機メッセンジャーが、いろいろな向きから写した写真を比べて測りました。',
    sources: [['NASA', 'https://www.nasa.gov/missions/first-global-topographic-model-of-mercury']],
  },
  ラフマニノフの内側の環: {
    figures: [
      ['環の直径', '約130 km'],
    ],
    text: '大きな衝突では、へこんだ地面がはね返って、中央に山ができます。衝突がもっと大きくなると、山は1つにまとまらず、環になります。1つの山になった例は、月のティコの中央丘で見られます。',
    sources: [['NASA', 'https://www.nasa.gov/missions/first-global-topographic-model-of-mercury']],
  },
  水星で最大の噴火の跡: {
    figures: [
      ['噴き出した物の広がり', '300 km以上'],
      ['火口の幅', '約40 km'],
      ['火口の深さ', '約2.7 km(この地図)'],
    ],
    text: '爆発するような噴火で、明るい物が広く飛び散った跡です。何が噴き出したのかを、探査機ベピコロンボが調べることになっています。地図には、正式な名前の Nathair Facula で載っています。',
    sources: [['ESA', 'https://www.esa.int/ESA_Multimedia/Images/2025/01/Lava_and_debris_brighten_Mercury_s_surface'], HEIGHTS],
  },

  エンタープライズ断崖: {
    figures: [
      ['長さ', '820〜1,000 km'],
      ['高さ', '3 km以上'],
    ],
    text: '水星が縮んでできた崖の中で、最大のものです。中が冷えて全体が縮むと、押された地面が割れ、片側がもう片側へ乗り上げて、長い崖になります。同じような崖が、水星のいたる所にあります。',
    sources: [
      ['NASA', 'https://science.nasa.gov/photojournal/enterprise-rupes/'],
      ['Watters 2021', 'https://doi.org/10.1038/s43247-020-00076-5'],
    ],
  },
  崖の縁: {
    figures: [
      ['落差', '約15 kmの間に約2.6 km(この地図)'],
    ],
    text: '地図を「標高」に切り替えると、崖を境に高さが変わる様子がよく分かります。月のリー・リンカーン断崖も、天体が縮んでできた同じしくみの崖ですが、高さは約80 mです。',
    sources: [HEIGHTS, ['NASA(月の断崖)', 'https://www.nasa.gov/press-release/goddard/2019/moonquakes']],
  },
  レンブラント盆地: {
    figures: [
      ['直径', '716 km'],
      ['大きさの順位', '水星で2番目の盆地'],
    ],
    text: 'エンタープライズ断崖は、この盆地の縁と床を切っています。先に盆地ができて、そのあとも水星が縮み続けたと分かります。このように、重なり方から、できた順番を読み取れます。',
    sources: [
      ['Watters 2021', 'https://doi.org/10.1038/s43247-020-00076-5'],
      ['米国地球物理学連合', 'https://blogs.agu.org/geospace/2015/05/29/a-shrinking-mercury-is-contracting-in-unexpected-ways'],
    ],
  },

  'カーシュ・クレーター': {
    figures: [
      ['直径', '58 km'],
      ['深さ', '約1.4 km(この地図)'],
      ['名前が決まった年', '2015年'],
    ],
    text: '人物写真で知られる写真家、ユーサフ・カーシュにちなむ名前で、公募で選ばれました。水星のクレーターには、画家、作家、作曲家など、芸術で名を残した人の名前を付ける決まりです。',
    sources: [
      ['国際天文学連合', 'https://iauarchive.eso.org/news/pressreleases/detail/iau1506/'],
      ['NASA', 'https://science.nasa.gov/photojournal/five-new-crater-names-for-mercury'],
      HEIGHTS,
    ],
  },

  // ---- 金星 ----
  マクスウェル山脈: {
    figures: [
      ['高さ', '平均の地面から約11 km'],
      ['頂上の気温', '約380℃(計算)'],
      ['頂上の気圧', '約43気圧(計算)'],
    ],
    text: '金星でいちばん高い山脈です。レーダーでは、決まった高さの範囲だけが明るく見え、いちばん高い所は、それほど明るくありません。その範囲だけに、黄鉄鉱のような、電波をよくはね返す鉱物があるという説があります。',
    note: '明るさは、目で見た色ではなく、電波のはね返り方です。実際は大気が濃く、これほど遠くまで見通せません。',
    sources: [['NASA', 'https://science.nasa.gov/photojournal/venus-maxwell-montes-and-cleopatra-crater/']],
  },
  金星でいちばん高い所: {
    figures: [
      ['標高', '約11 km'],
      ['1回に測った範囲', '直径10〜30 km'],
    ],
    text: '探査機マゼランが、電波の往復する時間から高さを測りました。1回に測る範囲が広いので、とがった頂上の高さは、正確には分かりません。火星のように、レーザーの光で細かく測ることは、厚い雲のためにできません。',
    sources: [
      ['NASA', 'https://science.nasa.gov/photojournal/venus-maxwell-montes-and-cleopatra-crater/'],
      ['マゼランのデータの説明書', 'https://pds-geosciences.wustl.edu/mgn/urn-nasa-pds-magellan_gxdr/document/gxdr_userguide.pdf'],
    ],
  },
  'クレオパトラ・クレーター': {
    figures: [
      ['直径', '約100 km'],
      ['深さ', '約2.5 km'],
    ],
    text: 'マクスウェル山脈の斜面にある、二重の衝突の跡です。形がゆがんでいないので、山脈が押し上げられたあとにできたと見られます。ここから出た大量の溶岩が、縁を破って流れ、東の谷を埋めました。',
    sources: [['NASA', 'https://science.nasa.gov/photojournal/venus-maxwell-montes-and-cleopatra-crater/']],
  },
  ラクシュミ高原: {
    figures: [
      ['高さ', '平均の地面から約3.5 km'],
    ],
    text: '高い山脈に囲まれた、広い溶岩の高原です。北にフレイヤ、西にアクナ、南にダヌの山脈が並び、東にマクスウェル山脈がそびえます。高原には、コレットとサカジャウィアという、大きな火口があります。',
    sources: [
      ['NASA/JPL', 'https://www.jpl.nasa.gov/images/pia00240-venus-lakshmi-planum/'],
      ['USGS', 'https://pubs.usgs.gov/sim/3116'],
    ],
  },

  マアト山: {
    figures: [
      ['高さ', '平均の地面から約9 km'],
      ['火口の広さ(1991年2月)', '2.2 km²'],
      ['火口の広さ(1991年10月)', '4.0 km²'],
    ],
    text: '金星の巨大な火山です。探査機マゼランが写した2枚の画像を比べると、8か月の間に、北側の火口が広がり、形も変わっていました。金星の火山が今も活動している証拠として、2023年に報告されました。',
    note: '明るさは、目で見た色ではなく、電波のはね返り方です。実際は大気が濃く、これほど遠くまで見通せません。',
    sources: [
      ['NASA/JPL', 'https://www.jpl.nasa.gov/news/nasas-magellan-data-reveals-volcanic-activity-on-venus/'],
      ['惑星協会(火口の広さ)', 'https://www.planetary.org/articles/possible-active-volcanism-on-venus'],
      ['山の高さ', 'https://link.springer.com/article/10.1038/s43247-023-00901-7'],
    ],
  },
  マアト山の頂上: {
    figures: [
      ['標高', '約8,880 m(この地図)'],
      ['有名な立体画像', '高さを22.5倍に誇張'],
    ],
    text: '1990年代に公開された有名な立体画像では、とがった山に見えます。高さを22.5倍に引き伸ばしてあるためで、実際は、何百kmもかけて下る、なだらかな山です。この画面では、高さを誇張していません。',
    sources: [['NASA/JPL', 'https://www.jpl.nasa.gov/images/pia00254-venus-3-d-perspective-view-of-maat-mons'], HEIGHTS],
  },
  'ウヴァイシ・クレーター': {
    figures: [
      ['直径', '約39 km'],
      ['金星のクレーターの数', '約900個'],
      ['地面の古さの平均', '約5億年'],
    ],
    text: '金星には、直径2 kmより小さい衝突の跡が、ほとんどありません。小さな隕石は、濃い大気の中で壊れてしまうからです。大きなクレーターの数も少ないので、地面が溶岩などで新しくなったと分かります。',
    sources: [
      ['Schaber ほか 1992', 'https://www.usgs.gov/publications/geology-and-distribution-impact-craters-venus-what-are-they-telling-us'],
      ['大気の働きの研究', 'https://ntrs.nasa.gov/citations/19950053362'],
    ],
  },

  // ---- 木星 ----
  大赤斑: {
    figures: [
      ['場所', '南緯22度'],
      ['幅', '約16,000 km(2017年)'],
      ['深さ', '雲の下へ350〜500 km'],
    ],
    text: '幅が地球の約1.3倍もある、高気圧の渦です。いちばん上のアンモニアの雲は、気圧が約570 hPaの高さにあります。その下の約5,000 hPaに、光を通さない雲が見つかり、水の雲とみられています。「メタンの波長」の地図に替えると明るく見えるのは、雲が高くまで届いているためです。',
    note: '雲の細かな形と、下の層の色は、想像です。',
    sources: [
      RED_SPOT,
      ['NASA/JPL(大きさ)', 'https://www.jpl.nasa.gov/news/nasas-juno-probes-the-depths-of-jupiters-great-red-spot'],
      ['NASA/JPL(波長ごとの写真)', 'https://www.jpl.nasa.gov/images/pia02865-jupiter-clouds-in-depth/'],
      ['NASA', 'https://science.nasa.gov/jupiter/facts/'],
    ],
  },
  ガリレオ探査機の突入地点: {
    figures: [
      ['突入した日', '1995年12月7日'],
      ['場所', '北緯6.6度、西経5.0度'],
      ['測り続けた時間', '58分'],
    ],
    text: '木星の大気に、初めて入った観測機が落ちた所です。パラシュートで降りながら、気温や気圧、風、成分を測りました。まわりより雲の少ない「ホットスポット」のふちに落ちたので、あるはずの厚い水の雲は見つかりませんでした。風は、深さ4,000 hPaで秒速170 mになり、その下でもほとんど弱まりませんでした。',
    note: '落ちた1995年の雲の切れ目を、今の地図に重ねてあります。切れ目の広さは、ほかのホットスポットの大きさの中央値に合わせました。雲の形は、想像です。',
    sources: [
      ['NASA', 'https://science.nasa.gov/mission/galileo-jupiter-atmospheric-probe/'],
      ['ホットスポットの研究(2013年)', 'https://arxiv.org/pdf/1302.0277'],
      ['木星の気温の研究(2022年)', 'https://arxiv.org/pdf/2205.12926'],
      PROBE,
    ],
  },
  探査機の最後の測定: {
    figures: [
      ['気圧', '約21,700 hPa'],
      ['気温', '約148℃'],
      ['高さ', '1,000 hPaの面の約132 km下'],
    ],
    text: 'ガリレオの観測機が、最後に気温と気圧を測った深さです。木星に入ってから約1時間で、ここまで落ちました。地球の海面の約21倍の気圧がかかりますが、木星の中心までは、まだ約7万 kmあります。',
    sources: [
      ['木星の内部の研究(2016年)', 'https://arxiv.org/pdf/1608.02685'],
      ['NASA', 'https://science.nasa.gov/mission/galileo-jupiter-atmospheric-probe/'],
    ],
  },
  木星のアンモニアの氷の雲: {
    figures: [
      ['気圧', '約570〜800 hPa'],
      ['気温', '−133〜−119℃'],
    ],
    text: 'いちばん上にある雲で、木星の縞模様は、主にこの雲を見ているものです。アンモニアは、約800 hPaより上の冷たい所で凍ります。縞や大赤斑に色を付けている物質が何なのかは、まだ分かっていません。',
    note: IMAGINED,
    sources: [RED_SPOT, ['縞模様の研究(2019年)', 'https://arxiv.org/pdf/1907.01822']],
  },
  木星の水硫化アンモニウムの雲: {
    figures: [
      ['気圧', '約1,300〜2,300 hPa'],
      ['気温', '−96〜−59℃'],
    ],
    text: 'アンモニアと硫化水素が結びついてできる雲と考えられています。大赤斑では、約1,300 hPaより深い所に、光をよくさえぎる雲が見つかりました。ガリレオの観測機も、1,300 hPaと1,600 hPaで、雲の底を通り抜けています。',
    note: `色と、${IMAGINED}`,
    sources: [RED_SPOT, PROBE],
  },
  木星の水の雲: {
    figures: [
      ['気圧', '約5,000〜6,000 hPa'],
      ['気温', '2〜19℃'],
    ],
    text: '大赤斑の下の約5,000 hPaに、光を通さない雲が見つかりました。その深さの気温から、ほぼ間違いなく水の雲とされています。木星の稲妻は、雲を下から照らす光として写っていて、水の雲で生まれると考えられています。ガリレオの観測機が落ちた所には、この雲はありませんでした。',
    note: `稲妻は、主に低気圧の性質を持つ縞で見つかっているので、ここでは描いていません。色と、${IMAGINED}`,
    sources: [RED_SPOT, ['縞模様の研究(2019年)', 'https://arxiv.org/pdf/1907.01822'], PROBE],
  },

  // ---- 土星 ----
  カッシーニが最後に入った緯度: {
    figures: [
      ['飛び込んだ日', '2017年9月15日'],
      ['緯度', '北緯 約10度'],
      ['土星を調べた年月', '13年'],
    ],
    text: '探査機カッシーニが、衛星を汚さずに残しておくため、自分から土星に飛び込んだ緯度です。雲の約1,900 km上で薄い大気に触れ、91秒のあいだ持ちこたえて、電波を送り続けました。南の空に見える明るい帯は、輪です。',
    note: '飛び込んだ経度は、確かな値が見つからなかったので、仮に決めました。日ざしは、実際と同じ、正午に近いころのものです。',
    sources: [
      ['NASA/JPL', 'https://www.jpl.nasa.gov/news/nasas-cassini-spacecraft-ends-its-historic-exploration-of-saturn'],
      ['NASA/JPL(最後の91秒)', 'https://www.jpl.nasa.gov/news/reconstructing-cassinis-plunge-into-saturn'],
      ['NASA/JPL(入った場所)', 'https://www.jpl.nasa.gov/news/cassini-spacecraft-makes-its-final-approach-to-saturn'],
    ],
  },
  土星のアンモニアの氷の雲: {
    figures: [
      ['気圧', '約700〜1,300 hPa'],
      ['気温', '−150〜−125℃'],
    ],
    text: '土星の、いちばん上の濃い雲です。その上には、日光でできた、もやの層があります。アンモニアの氷の印は、2010〜2011年の大嵐の所や、北極のまわりで見つかりました。',
    note: `高さは、北極のまわりの観測から求められた、400〜1,300 hPaの範囲で決めました。${IMAGINED}`,
    sources: [SATURN_POLE, ['土星の大気の研究(2015年)', 'https://arxiv.org/pdf/1510.05690']],
  },
  土星の下の雲の層: {
    figures: [
      ['気圧', '約2,700〜4,500 hPa'],
      ['気温', '−86〜−54℃(計算)'],
    ],
    text: '北極のまわりを調べたカッシーニの観測から、この深さに雲があると分かりました。水硫化アンモニウムと水の氷が、混ざっているのかもしれません。水だけの雲は、さらに深い、約20,000 hPaのあたりにあると考えられています。',
    note: `この緯度でも同じ深さにあるかは、分かっていません。色と、${IMAGINED}`,
    sources: [SATURN_POLE, PROBE],
  },

  // ---- 天王星 ----
  天王星の北の極冠のふち: {
    figures: [
      ['場所', '北緯47度'],
      ['極冠が明るくなった年', '2014年以降'],
      ['近くの風', '秒速約260 m'],
    ],
    text: '北緯45度のあたりを境に、極の側が明るく見えます。この「極冠」は、2007年に北半球が春を迎えてから、目立つようになりました。極の近くは、赤い光を吸うメタンが少ないうえに、もやの様子も変わっていると考えられますが、詳しい理由は分かっていません。',
    note: `もやの層は、すき間のない雲として描いています。${IMAGINED}`,
    sources: [URANUS],
  },
  天王星のもやの層: {
    figures: [
      ['気圧', '約1,000〜2,000 hPaの中'],
      ['気温', '−194〜−189℃'],
    ],
    text: 'メタンが凍り始める高さにある、濃いもやの層です。高い所で日光が作ったもやの粒が、ここに集まります。メタンは、その粒のまわりで凍ると、すぐに雪になって落ちると考えられています。この層が海王星より厚いので、天王星のほうが淡い色に見えます。',
    note: `ここでは、1,100〜1,300 hPaに置きました。${IMAGINED}`,
    sources: [HAZY, URANUS],
  },
  天王星の硫化水素の雲: {
    figures: [
      ['気圧', '約2,000〜4,000 hPa'],
      ['気温', '−177〜−150℃'],
    ],
    text: '硫化水素が凍った雲と考えられています。硫化水素は、腐った卵のようなにおいのする気体で、2018年に、雲の上で見つかりました。もっと深い所で、アンモニアと結びついて雲になり、余った分がここまで昇ってくるようです。',
    note: `5,000 hPaより深いとする研究もあります。色と、${IMAGINED}`,
    sources: [URANUS, HAZY],
  },

  // ---- 海王星 ----
  海王星のメタンの白い雲: {
    figures: [
      ['場所', '北緯38.7度'],
      ['地図を写した日', '2026年8月31日〜9月1日'],
      ['まわりの風', '時速2,000 km以上の所も'],
    ],
    text: 'もやの層のずっと上に浮かぶ、メタンの氷の雲です。1989年にボイジャー2号は、幅50〜200 kmのすじ雲が、約50 km下の雲に影を落としている所を写しました。海王星の雲は、短い間に姿を変えます。大きなものは、アマチュアの望遠鏡でも追いかけられます。',
    note: 'ハッブル宇宙望遠鏡の地図で、白い雲の見える所を選びました。雲の細かな形は、想像です。',
    sources: [['NASA/JPL', 'https://www.jpl.nasa.gov/images/pia00058-neptune-clouds-showing-vertical-relief/'], ICE_GIANTS, ['NASA', 'https://science.nasa.gov/neptune/facts/']],
  },
  海王星のメタンの氷の白い雲: {
    figures: [
      ['気圧', '約200 hPa'],
      ['気温', '約−221℃'],
      ['氷の粒の大きさ', '約0.002 mm'],
    ],
    text: 'いちばん冷たい高さの近くに浮かぶ、薄い雲です。メタンが凍り始める約1,400 hPaの高さより、ずっと上にあります。メタンは赤い光や赤外線を吸いますが、この雲は高い所にあって、光がメタンをあまり通らないので、「メタンの波長」の地図では、まわりより明るく見えます。',
    note: `もやの層から雲までの高さは、2022年の研究に合わせて、約30 kmにしました。${IMAGINED}`,
    sources: [HAZY, ICE_GIANTS],
  },
  海王星のもやの層: {
    figures: [
      ['気圧', '約1,000〜2,000 hPaの中'],
      ['気温', '−201〜−192℃'],
    ],
    text: 'メタンが凍り始める高さにある、もやの層です。天王星の同じ層より薄いので、海王星のほうが、少し濃い青に見えます。もし大気にメタンがなければ、どちらの惑星も白っぽく見えるはずだと、2022年の研究は計算しています。',
    note: `ここでは、1,000〜1,400 hPaに置きました。${IMAGINED}`,
    sources: [HAZY],
  },
  海王星の硫化水素の雲: {
    figures: [
      ['気圧', '約3,000〜6,000 hPa'],
      ['気温', '−165〜−141℃'],
    ],
    text: '見えている雲のうち、いちばん深い層です。1989年にボイジャー2号が見つけた「大暗斑」のような黒い斑点は、この層が暗くなっている所らしいと、2022年に報告されました。',
    note: `5,000 hPaより深いとする研究もあります。色と、${IMAGINED}`,
    sources: [HAZY, ICE_GIANTS],
  },
};
