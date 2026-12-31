"""惑星の位置と向き。太陽系の天体暦 DE421(JPL)と、国際天文学連合の自転の式(WGCCRE 2015)による。

  pip install jplephem de421
"""
import datetime

import de421
import numpy as np
from jplephem.ephem import Ephemeris

AU = 149597870.7  # km
LIGHT = 299792.458  # km/s
J2000 = 2451545.0

# 赤道半径と極半径(km)、北極の赤経と赤緯、本初子午線の角度と1日あたりの回転(度)。T は J2000 からの世紀
# 天王星と金星は、国際天文学連合の決まりでは、北極が太陽系の北側を向くように取り、自転は逆向きになる
BODIES = {
    'mercury': (2440.53, 2438.26, lambda T: (281.0103 - 0.0328 * T, 61.4155 - 0.0049 * T), (329.5988, 6.1385108)),
    'venus': (6051.8, 6051.8, lambda T: (272.76, 67.16), (160.20, -1.4813688)),
    'earth': (6378.1366, 6356.7519, lambda T: (-0.641 * T, 90 - 0.557 * T), (190.147, 360.9856235)),
    'mars': (3396.19, 3376.20, lambda T: (317.681 - 0.106 * T, 52.887 - 0.061 * T), (176.630, 350.89198226)),
    'jupiter': (71492, 66854, lambda T: (268.056595 - 0.006499 * T, 64.495303 + 0.002413 * T), (284.95, 870.5360000)),
    'saturn': (60268, 54364, lambda T: (40.589 - 0.036 * T, 83.537 - 0.004 * T), (38.90, 810.7939024)),
    'uranus': (25559, 24973, lambda T: (257.311, -15.175), (203.81, -501.1600928)),
    'neptune': (24764, 24341, lambda T: (299.36 + 0.70 * np.sin(node(T)), 43.46 - 0.51 * np.cos(node(T))), (249.978, 541.1397757)),
}

ephemeris = Ephemeris(de421)


def node(T):
    return np.radians(357.85 + 52.316 * T)


def julian(when):
    """協定世界時から、力学時のユリウス日へ(うるう秒は2017年からの37秒のまま)"""
    return (when - datetime.datetime(2000, 1, 1, 12)).total_seconds() / 86400 + J2000 + 69.184 / 86400


def heliocentric(name, jd):
    """太陽から見た位置(km、J2000 の赤道座標)"""
    sun = ephemeris.position('sun', jd)
    if name in ('earth', 'moon'):
        centre = ephemeris.position('earthmoon', jd)
        moon = ephemeris.position('moon', jd)  # 地球から見た月
        earth = centre - moon * ephemeris.earth_share
        return (earth if name == 'earth' else earth + moon).ravel() - sun.ravel()
    return (ephemeris.position(name, jd) - sun).ravel()


def unit(v):
    return v / np.linalg.norm(v)


class View:
    """ある時刻に、地球から見た惑星。光の届く時間のずれを含む"""

    def __init__(self, name, jd):
        self.equator, self.polar, pole, (w0, w1) = BODIES[name]
        earth = heliocentric('earth', jd)
        late = 0.0
        for _ in range(3):
            planet = heliocentric(name, jd - late)
            self.distance = np.linalg.norm(planet - earth)
            late = self.distance / LIGHT / 86400
        self.sun_distance = np.linalg.norm(planet)
        T = (jd - late - J2000) / 36525
        ra, dec = np.radians(pole(T))
        self.pole = np.array([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)])
        crossing = np.array([-np.sin(ra), np.cos(ra), 0])  # 赤道面が、天の赤道を南から北へ横切る向き
        spin = np.radians(w0 + w1 * (jd - late - J2000))
        self.x = crossing * np.cos(spin) + np.cross(self.pole, crossing) * np.sin(spin)  # 経度0度の向き
        self.y = np.cross(self.pole, self.x)
        toward = unit(planet - earth)
        self.to_earth, self.to_sun = -toward, -unit(planet)
        ra, dec = np.arctan2(toward[1], toward[0]), np.arcsin(toward[2])
        self.east = np.array([-np.sin(ra), np.cos(ra), 0])
        self.north = np.array([-np.sin(dec) * np.cos(ra), -np.sin(dec) * np.sin(ra), np.cos(dec)])

    def latlon(self, direction):
        """惑星の中心から見た向きの、緯度(中心から測る)と東経(度)"""
        return np.degrees(np.arcsin(direction @ self.pole)), np.degrees(np.arctan2(direction @ self.y, direction @ self.x)) % 360

    def surface(self, lat, lon):
        """表面の点と、外向きの垂直の向き。lat は水平面に対する緯度(planetographic)、lon は東経(ラジアン)"""
        squash = (self.polar / self.equator) ** 2
        across = self.equator / np.sqrt(np.cos(lat) ** 2 + squash * np.sin(lat) ** 2)
        out = np.cos(lon)[..., None] * self.x + np.sin(lon)[..., None] * self.y
        normal = np.cos(lat)[..., None] * out + np.sin(lat)[..., None] * self.pole
        point = (across * np.cos(lat))[..., None] * out + (across * squash * np.sin(lat))[..., None] * self.pole
        return point, normal
