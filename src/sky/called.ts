// 星と星座の、ほかの呼び方(FR-77)。検索でだけ使う。漢字の表記、通称、片仮名の書き方の違いを、空白で区切って並べる。
// 星座は略号(「座」は付けない)、星は輝星カタログの番号、惑星は種類で引く
export const CALLED: Readonly<Record<string, string | undefined>> = {
  venus: '明けの明星 宵の明星',

  Aps: '風鳥', Aqr: '水瓶 水がめ', Aql: '鷲', Ara: '祭壇', Ari: '牡羊 雄羊', Aur: '馭者 御者', Boo: '牛飼 牛飼い', Cae: '彫刻具', Cam: '麒麟',
  Cnc: '蟹', CVn: '猟犬', CMa: '大犬', CMi: '小犬 子犬', Cap: '山羊', Car: '竜骨', Cas: 'カシオペア', Cen: 'ケンタウロス', Cet: '鯨', Col: '鳩',
  Com: '髪 髪の毛', CrA: '南の冠 南冠', CrB: '冠 北の冠', Crv: '烏 鴉', Cru: '南十字', Cyg: '白鳥', Del: '海豚', Dor: '旗魚', Dra: '竜 龍',
  Equ: '小馬 子馬', For: '炉', Gem: '双子', Gru: '鶴', Her: 'ヘラクレス', Hor: '時計', Hya: '海蛇', Hyi: '水蛇', Lac: '蜥蜴', Leo: '獅子',
  LMi: '小獅子 子獅子', Lep: '兎', Lib: '天秤', Lup: '狼', Lyn: '山猫', Lyr: '琴', Men: 'テーブル山', Mic: '顕微鏡', Mon: '一角獣', Mus: '蝿 蠅',
  Nor: '定規', Oct: '八分儀', Oph: '蛇遣い 蛇使い 蛇遣', Pav: '孔雀', Peg: 'ペガサス', Phe: '鳳凰', Pic: '画架', Psc: '魚', PsA: '南の魚 南魚',
  Pup: '艫 船尾', Pyx: '羅針盤', Sge: '矢', Sgr: '射手', Sco: '蠍', Scl: '彫刻室', Sct: '盾 楯', Ser: '蛇', Sex: '六分儀', Tau: '牡牛 雄牛',
  Tel: '望遠鏡', Tri: '三角', TrA: '南の三角 南三角', Tuc: '巨嘴鳥', UMa: '大熊', UMi: '小熊 子熊', Vel: '帆', Vir: '乙女', Vol: '飛魚 飛び魚',
  Vul: '小狐 子狐',

  424: 'ポラリス', 7001: '織姫 織姫星 織女星 おりひめ ヴェガ', 7557: '彦星 牽牛星 ひこぼし', 2061: 'ペテルギウス', 5340: 'アルクトゥルス アルクトゥールス',
  5459: 'アルファ・ケンタウリ', 8728: 'フォマルハウト', 472: 'アケナル',
};

// 星座とは別の、よく知られた星の並びと、それを作る星の番号(hoshi-stars の表による)
export const GROUPS: readonly { name: string; latin: string; also: string; stars: readonly number[] }[] = [
  { name: '北斗七星', latin: 'Big Dipper', also: '北斗', stars: [4301, 4295, 4554, 4660, 4905, 5054, 5191] },
  { name: '夏の大三角', latin: 'Summer Triangle', also: '夏の大三角形', stars: [7001, 7557, 7924] },
  { name: '冬の大三角', latin: 'Winter Triangle', also: '冬の大三角形', stars: [2061, 2491, 2943] },
  { name: '春の大三角', latin: 'Spring Triangle', also: '春の大三角形', stars: [5340, 5056, 4534] },
  { name: '秋の四辺形', latin: 'Great Square of Pegasus', also: '秋の大四辺形 ペガススの四辺形', stars: [8781, 8775, 15, 39] },
  { name: 'すばる', latin: 'Pleiades', also: '昴 プレアデス プレアデス星団 M45', stars: [1145, 1149, 1142, 1156, 1165, 1178] },
  { name: '南十字星', latin: 'Southern Cross', also: '', stars: [4730, 4763, 4853, 4656] },
  { name: 'オリオンの三つ星', latin: "Orion's Belt", also: '三つ星', stars: [1852, 1903, 1948] },
];
