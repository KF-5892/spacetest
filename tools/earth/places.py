"""降りられる場所。座標は、中心 lat, lon に接する平面の上で x=東, z=南(単位は m)"""
import numpy as np
from pyproj import Transformer

# water: 川や海の水面の標高(m)
# surface: 地面だけの標高が粗いので、屋根まで含めた標高から地面を推定する
# surveyed: 標高が、建物を除いた測量によるもの
# omit: 作り込んだ模型に置き換える建物。(緯度, 経度, 半径 m)
# monuments: 窓のない石造りとして描く建物
# bridges: 水面から高い橋。(緯度, 経度, 半径 m, 水面からの高さ m)
PLACES = {
    'tokyo': {
        'lat': 35.6655, 'lon': 139.7555, 'water': 0.0, 'surface': True,
        'omit': [(35.65858, 139.74543, 62), (35.71006, 139.8107, 45)],  # 東京タワー、東京スカイツリー
        'monuments': [(35.67588, 139.74486, 130), (35.71476, 139.79666, 60)],  # 国会議事堂、浅草寺
        'bridges': [(35.6365, 139.7633, 520, 52), (35.6116, 139.8277, 700, 55)],  # レインボーブリッジ、東京ゲートブリッジ
    },
    'newyork': {
        'lat': 40.7400, 'lon': -73.9900, 'water': 0.0, 'surveyed': True,
        'omit': [(40.68925, -74.04451, 24)],  # 自由の女神
        'monuments': [(40.68925, -74.04451, 90)],
        'bridges': [(40.7061, -73.9969, 420, 41), (40.7075, -73.9908, 480, 41), (40.7136, -73.9724, 520, 41), (40.7568, -73.9545, 600, 40), (40.7800, -73.9250, 700, 41)],
        'regions': {'manhattan': [(40.7005, -74.0195), (40.7090, -73.9760), (40.7280, -73.9705), (40.7440, -73.9700), (40.7600, -73.9560), (40.7770, -73.9410), (40.7970, -73.9280), (40.8350, -73.9330),
                                  (40.8600, -73.9250), (40.8600, -73.9500), (40.7560, -74.0100), (40.7050, -74.0200)]},
    },
    'paris': {
        'lat': 48.8620, 'lon': 2.3150, 'water': 26.7,
        'omit': [(48.85826, 2.29450, 95)],  # エッフェル塔
        'monuments': [(48.87379, 2.29504, 60), (48.85296, 2.34990, 75), (48.88670, 2.34310, 60), (48.85500, 2.31253, 60), (48.84622, 2.34607, 60)],  # 凱旋門、ノートルダム、サクレ・クール、アンヴァリッド、パンテオン
        'bridges': [],
    },
}


class Plane:
    """緯度経度と、街の中心に接する平面(横メルカトル図法)の行き来"""

    def __init__(self, name):
        place = PLACES[name]
        self.lat, self.lon = place['lat'], place['lon']
        local = f"+proj=tmerc +lat_0={self.lat} +lon_0={self.lon} +k=1 +ellps=WGS84 +units=m"
        self._to = Transformer.from_crs('EPSG:4326', local, always_xy=True)
        self._back = Transformer.from_crs(local, 'EPSG:4326', always_xy=True)

    def flat(self, lon, lat):
        x, y = self._to.transform(lon, lat)
        return np.asarray(x), -np.asarray(y)

    def globe(self, x, z):
        return self._back.transform(x, -np.asarray(z))

    def box(self, half):
        """中心から half m の正方形を含む (西, 南, 東, 北)"""
        edge = np.linspace(-half, half, 33)
        side = np.full(33, float(half))
        lon, lat = self.globe(np.concatenate([edge, edge, side, -side]), np.concatenate([side, -side, edge, edge]))
        return float(min(lon)), float(min(lat)), float(max(lon)), float(max(lat))
