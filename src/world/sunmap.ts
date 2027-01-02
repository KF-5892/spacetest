import * as THREE from 'three';
import { BODIES, homeOf, isSatellite } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import { FIRST_DATE, LAST_DATE } from '../sky/orbits';
import {
  SUN_COLORS, Slow, TURNS, backward, dailySun, dayOf, edgeOf, halfDay, leanOf, lostDay, lostSun, peakOf, seasonOf, shadeOf, slow, slowSun, sunAt, sunColor, turnTime, yearMs,
} from '../sky/seasons';
import type { Sun } from '../sky/seasons';
import { dayText, hourText, lengthText, lsText, slashed, ticksOf } from '../ui/daywords';
import { number, three } from '../ui/words';
import type { Jump, Legend, Readout } from './charted';
export { seasonCard } from '../seasoncards';

// ============================================================
// 天体の上に重ねる「日当たり」の地図(FR-83)。1日の平均の日光で塗り、夜の側、太陽が真上の所、白夜と極夜の境を示す。
// 塗るのは mapped.ts で、ここでは、値の画像・凡例・読み取り・名前・季節の変わり目の日を作る。計算は sky/seasons.ts
// ============================================================

const { radToDeg, degToRad, clamp, euclideanModulo } = THREE.MathUtils;
const UPRIGHT = 4; // 軸の傾きがこれより小さければ、季節の違いはほとんどない(度)
const ASIDE = 30;  // 境の名前を置く経度。見ている所の真ん中からの角度(度)
const NONE = 99;   // 境がないときの緯度

// 名前と、それを置ける所。天体に固定した座標で、先のものから選ぶ
interface Mark {
  title: string;
  color: string;
  aside: boolean; // 指す所を隠さないように、ずらして置くか
  spots: THREE.Vector3[];
}

export class SunMap {
  readonly texture: THREE.DataTexture; // 1日の平均の日光。凡例の両端を±1とする。1行目が北極、1列目が経度-180度
  readonly size: THREE.Vector2;        // 升目の数。水星と衛星のほかは、経度によらないので1列
  readonly limits = new THREE.Vector2(); // 白夜の境と、極夜の境の緯度(度)
  readonly colors = SUN_COLORS;
  readonly legend: Legend;
  dark = false; // いま、惑星の影の中にいるか(食)
  private shade = 0; // 食の半分の角度(ラジアン)。食がなければ0
  private readonly slow: Slow | null;
  private readonly most: number; // 凡例の右の端(W/m2)。日を変えても比べられるよう、その天体の1年でいちばん多い値に決めておく
  private now: Sun;
  private filled: Sun;   // 画像を作ったときの値
  private readonly day: number; // 1日(昼と夜の1回り)の長さ(ミリ秒)。その何倍かだけ日時を動かすと、同じ面を見比べられる
  private readonly same: boolean; // そうするか。1日が長い天体では、季節がずれるので、しない。地球は、いつも同じ向きに見せているので、要らない
  private planned = NaN; // 季節の変わり目を調べた日時
  private plan: readonly Jump[] = [];

  constructor(private readonly kind: BodyKind, date: number) {
    this.slow = slow(kind) ? slowSun() : null;
    this.day = dayOf(kind) * 3600000;
    this.same = kind !== 'earth' && this.day < 0.02 * yearMs(kind);
    const { high, ticks } = ticksOf(peakOf(kind, date));
    this.most = high;
    this.legend = {
      low: 0, high, unit: 'W/m²', colors: SUN_COLORS.map(([share, color]) => [share * high, color] as const), ticks, value: (at) => at.sun?.mean ?? null,
      note: '1日の平均の日光(大気の上)。斜線は夜',
    };
    const [wide, tall] = this.slow ? [Slow.WIDE, Slow.TALL] : isSatellite(kind) ? [48, 181] : [1, 361];
    this.size = new THREE.Vector2(wide, tall);
    this.texture = new THREE.DataTexture(new Uint16Array(wide * tall), wide, tall, THREE.RedFormat, THREE.HalfFloatType);
    this.texture.wrapS = THREE.RepeatWrapping;
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.now = this.filled = sunAt(kind, date);
    this.fill();
    this.hide();
  }

  // 日時に合わせる
  update(date: number): void {
    const { filled, now, kind } = this;
    if (date === now.date) return;
    this.now = sunAt(kind, date);
    this.hide();
    if (Math.abs(this.now.lat - filled.lat) < 0.01 && Math.abs(this.now.flux / filled.flux - 1) < 5e-4) return; // 塗り直すほどの違いはない
    this.filled = this.now;
    this.fill();
  }

  // 食かどうかを調べる。太陽が真上に来る経度が、惑星に向いた0度に近い間
  private hide(): void {
    this.shade = shadeOf(this.kind, this.now);
    this.dark = Math.abs(euclideanModulo(this.now.lon + 180, 360) - 180) < radToDeg(this.shade);
  }

  private fill(): void {
    const { slow: still, filled, most, kind } = this;
    const { data, width, height } = this.texture.image as { data: Uint16Array; width: number; height: number };
    const shade = shadeOf(kind, filled);
    for (let i = 0; i < height; i++) {
      const lat = 90 - (180 * i) / (height - 1);
      const whole = still ? 0 : dailySun(filled, lat);
      for (let j = 0; j < width; j++) {
        const mean = still ? still.mean[i * width + j] : shade ? whole - lostSun(filled, lat, (360 * j) / width - 180, shade) : whole;
        data[i * width + j] = THREE.DataUtils.toHalfFloat((2 * mean) / most - 1);
      }
    }
    this.texture.needsUpdate = true;
    this.limits.set(edgeOf(kind, filled, true) ?? NONE, edgeOf(kind, filled, false) ?? NONE);
  }

  // 地面に垂直な向き up と、太陽の向き sun(どちらも、天体に固定した座標)から、そこの日の当たり方を読む
  at(up: THREE.Vector3, sun: THREE.Vector3): NonNullable<Readout['sun']> {
    const { kind, now, slow: still, most, shade } = this;
    const [lat, lon] = [radToDeg(Math.asin(clamp(up.y, -1, 1))), eastOf(up)];
    const mean = still ? still.at(lat, lon) : dailySun(now, lat) - (shade && lostSun(now, lat, lon, shade));
    const half = halfDay(kind, now, lat);
    const lost = shade && (dayOf(kind) * lostDay(lon, half, shade)) / (2 * Math.PI);
    const part = (12 * half) / Math.PI;
    const turn = (lon - eastOf(sun)) * (backward(kind) ? -1 : 1); // 太陽が真上に来ている経度から、昼すぎの側へ測った角度
    const high = 90 - radToDeg(up.angleTo(sun));
    const hour = euclideanModulo(turn / 15 + 12, 24);
    return {
      mean, high, hour, color: `rgb(${sunColor(mean / most)})`,
      lines: [
        `1日の平均 ${three(mean)} W/m²`,
        half === 0 ? '1日じゅう夜(極夜)' : `${half === Math.PI ? '1日じゅう昼' : `昼 ${lengthText((dayOf(kind) * half) / Math.PI)}`}(${lost > 1 / 120 ? `うち食 ${lengthText(lost)}` : half === Math.PI ? '白夜' : `${hourText(12 - part)}〜${hourText(12 + part)}`})`,
        `いま ${hourText(hour)} ${this.dark && high > 0 ? `${BODIES[homeOf(kind)].name}の影の中(食)` : `太陽${high < 0 ? 'は地平線の下' : 'の高さ'} ${number(Math.abs(high), 1)}°`}`,
      ],
    };
  }

  // いまの季節の、短い説明
  get note(): string {
    const { kind, now } = this;
    const lean = leanOf(kind, now.date);
    const season = this.slow ? '公転の2回分で、1日が過ぎる。太陽に近いときに正午になる、経度0°と180°のあたりが、光を多く受ける'
      : `${lean < UPRIGHT ? `軸の傾きが${number(lean, 1)}°しかなく、季節の違いはほとんどない` : `北半球は${seasonOf(now.turn)}、南半球は${seasonOf(now.turn, true)}`}(Ls ${lsText(now.turn)})`;
    return season + (kind === 'earth' ? '。選んだ街が正午になる向きに回してある' : kind === 'saturn' ? '。輪の影は入れていない' : this.shade ? `。経度0°の側は、正午ごろ${BODIES[homeOf(kind)].name}の影に入る(食)ので、光が少ない` : '');
  }

  // 保存する画像に添える説明
  get about(): string {
    const { kind, now } = this;
    return `日当たり: 色は、地面の1 m²に届く日光の、1日(昼と夜の1回り。${this.slow ? '公転の2回分で、' : ''}${lengthText(dayOf(kind))})の平均。空気や雲で弱まる前の値で、${dayText(now.date)}の太陽の向きと距離から計算した。`
      + `斜線は夜、丸は太陽が真上に来ている所。時刻は、太陽がいちばん高いときを12時とした、その土地の時刻。${this.note}${this.slow ? '' : '。Ls は、北半球の春分を0°として測る、季節の角度'}`;
  }

  // 太陽が真上に来ている所と、白夜や極夜になる所の境の名前。shape は、楕円体の3つの軸の長さ
  marks(sun: THREE.Vector3, eye: THREE.Vector3, shape: THREE.Vector3): Mark[] {
    const ground = (up: THREE.Vector3) => up.multiply(shape).normalize().multiply(shape); // 地面に垂直な向きが up になる所
    const near = eastOf(eye);
    const sides = Array.from({ length: 24 }, (_, i) => 15 * i); // 名前が動き回らないよう、15度ごとの経度から選ぶ
    const far = (lon: number) => Math.abs(Math.abs(euclideanModulo(lon - near + 180, 360) - 180) - ASIDE);
    sides.sort((a, b) => far(a) - far(b));
    const along = (title: string, color: string, lat: number): Mark[] => (Math.abs(lat) > 89 ? [] : [{
      title, color, aside: false,
      spots: sides.map((lon) => ground(new THREE.Vector3().setFromSphericalCoords(1, degToRad(90 - lat), degToRad(lon + 90)))),
    }]);
    return [{ title: '太陽が真上', color: '#ffce71', aside: true, spots: [ground(sun.clone())] }, ...along('白夜の境', '#fff2db', this.limits.x), ...along('極夜の境', '#7fa6f5', this.limits.y)];
  }

  // 季節の変わり目へ移るための日時。次に来るものを選び、暦の範囲の外なら、前のものにする。季節が変わった、すぐあとの日時にする
  get jumps(): readonly Jump[] {
    const { kind, now: { date } } = this;
    const year = yearMs(kind);
    if (Math.abs(date - this.planned) < year / 2000) return this.plan;
    this.planned = date;
    return (this.plan = TURNS.map((name, i) => {
      const next = turnTime(kind, 90 * i, date);
      const last = turnTime(kind, 90 * i, next - 1.5 * year);
      const here = [last, next].find((at) => Math.abs(at - date) < (this.same ? 1.01 * this.day : 0) + year / 1000);
      const at = here ?? [next, last].find((one) => one >= FIRST_DATE && one <= LAST_DATE);
      return { name, now: here !== undefined, more: at === undefined ? `${new Date(next).getUTCFullYear()}年` : slashed(at), at: at === undefined ? null : this.same ? date + Math.ceil((at - date) / this.day) * this.day : at + 60000 };
    }));
  }

  later(from: number, part: number): number {
    const time = part * yearMs(this.kind);
    return from + (this.same ? Math.round(time / this.day) * this.day : time);
  }

  close(): void {
    this.texture.dispose();
  }
}

// その向きの、東経(度)
const eastOf = ({ x, z }: THREE.Vector3): number => radToDeg(Math.atan2(-z, x));
