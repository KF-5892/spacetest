import * as THREE from 'three';
import { distanceText } from '../sky/almanac';
import { AU_KM, BODIES, SYSTEMS, homeOf } from '../sky/bodies';
import type { BodyKind } from '../sky/bodies';
import { CALLED, GROUPS } from '../sky/called';
import { equatorial } from '../sky/orbits';
import { designation, equatorialText, farText, magnitudeText, starName } from '../sky/stars';
import type { Constellation, Star } from '../sky/stars';
import { RING } from '../world/heavens';
import type { Heavens, Wanderer } from '../world/heavens';
import { number } from './words';

// ============================================================
// 星空の読み方(FR-77): 照準の先の星や惑星の説明、空に重ねる名前、名前での検索
// ============================================================

// 大きさのある天体。太陽のほか、宇宙では近くの惑星と月、月面では地球
export interface Disc {
  name: string;
  way: THREE.Vector3; // 景色の座標での向き
  half: number;       // 見かけの半径(ラジアン)
  km: number;         // 距離
  lit: number | null; // 光って見える部分の割合。太陽では null
  marked: boolean;    // 名前を、目印(HUD)で出しているか
}

export interface Sight {
  title: string;
  facts: string;
  spot: string;
  note: string;
}

// 空に重ねる名前。look は、文字の見た目
export interface SkyName {
  title: string;
  look: 'planet' | 'figure' | 'lit' | 'star' | 'letter' | 'circle';
  way(out: THREE.Vector3): THREE.Vector3; // 景色の座標での向き
  off: number; // 指す物から下へずらす角度(ラジアン)。物の半径にあたる。負なら、ずらさない
}

// 名前でさがせる、星と星座
export interface Find {
  words: string; // 候補に出す言葉
  also: readonly string[]; // ほかの呼び方
  name: string;
  listed: boolean; // 候補に出すか。名前のない星は、符号を打ち込んだときだけ見つかる
  way(): THREE.Vector3; // 景色の座標での向き。近くの天体では、空に見えないとき(足もとにあるとき)のもの
}

export const STAR_CREDIT = '星: 輝星カタログ第5版(Hoffleit・Warren 1991)';

const BRIGHT = 1.65;  // いつも名前を出す星の明るさ
const LETTER = 4.6;   // 照準の先の星座で、符号を出す星の明るさ
const SUN_KM = 695700; // 太陽の半径
const CHOICES = 12;   // 黄道と赤道の名前を置ける所の数
const FICKLE = '明るさが大きく変わる星。等級は明るいころのもので、ふだんは肉眼で見えないことが多い';
const CLOSE = 'つの星がごく近くに並び、肉眼では1つに見えるので、明るさを合わせてある';

const { degToRad, radToDeg } = THREE.MathUtils;
const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
const CENTRE = equatorial(degToRad(266.405), degToRad(-28.936), new THREE.Vector3()); // 銀経と銀緯が0の向き

export function angleText(angle: number): string {
  const degrees = radToDeg(angle);
  return degrees >= 1 ? `${number(degrees, degrees < 10 ? 1 : 0)}°` : degrees >= 1 / 60 ? `${number(degrees * 60)}′` : `${number(degrees * 3600)}″`;
}

// sun は太陽の向き、au は太陽からの距離(天文単位)
export function sunDisc(sun: THREE.Vector3, au: number): Disc {
  return { name: '太陽', way: sun, half: Math.asin(SUN_KM / (au * AU_KM)), km: au * AU_KM, lit: null, marked: false };
}

export class SkyGuide {
  private readonly tmp = new THREE.Vector3();
  private readonly back = new THREE.Quaternion();
  private finds: Find[] = [];
  private found: BodyKind | null = null; // finds を作ったときにいた惑星

  constructor(private readonly heavens: Heavens) {}

  // いる天体の名前を付けた、天球の線の名前。地球では付けない
  private own(title: string): string {
    const { home } = this.heavens;
    return home === 'earth' ? title : `${BODIES[home].name}の${title}`;
  }

  private turned(way: THREE.Vector3): THREE.Vector3 {
    return way.clone().applyQuaternion(this.heavens.group.quaternion);
  }

  // 景色の座標の向きを、黄道の座標へ直す
  inward(way: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(way).applyQuaternion(this.back.copy(this.heavens.group.quaternion).invert());
  }

  // ---- 照準の先 ----

  // way は景色の座標での向き、reach は照準とみなす広さ(ラジアン)
  read(way: THREE.Vector3, reach: number, discs: readonly Disc[]): Sight | null {
    const { sky, wanderers } = this.heavens;
    const at = this.inward(way, this.tmp);
    const disc = discs.filter((one) => way.angleTo(one.way) < Math.max(one.half, 0.5 * reach)).sort((a, b) => a.km - b.km)[0] as Disc | undefined; // 手前のもの
    const spot = `赤経 ${equatorialText(at).replace(' ', ' 赤緯 ')}`;
    if (disc) {
      const lit = disc.lit === null ? '' : ` ${Math.round(100 * disc.lit)}%が光る`;
      return { title: disc.name, facts: `直径 ${angleText(2 * disc.half)}${lit} ${distanceText(disc.km)}`, spot, note: '' };
    }
    const score = (to: THREE.Vector3, magnitude: number) => to.distanceTo(at) / reach + 0.1 * magnitude;
    const planet = wanderers.filter((one) => one.way.angleTo(at) < reach).sort((a, b) => score(a.way, a.magnitude) - score(b.way, b.magnitude))[0] as Wanderer | undefined;
    const star = sky?.near(at, reach) ?? null;
    if (planet && (!star || score(planet.way, planet.magnitude) < score(star.way, star.magnitude))) {
      return {
        title: BODIES[planet.kind].name, spot: `赤経 ${equatorialText(planet.way).replace(' ', ' 赤緯 ')}`, note: '',
        facts: `${magnitudeText(planet.magnitude)} ${distanceText(planet.au * AU_KM)}${sky ? ` ${sky.at(planet.way).name}の方向` : ''}`,
      };
    }
    if (!sky) return null;
    const turn = this.heavens.pole.dot(at);
    const pole = Math.abs(turn) > Math.cos(RING) ? `${this.own(turn > 0 ? '天の北極' : '天の南極')}のそば。空は、ここを中心に回って見える` : '';
    if (!star) {
      const { name, latin } = sky.at(at);
      return { title: `${name} ${latin}`, facts: '', spot, note: pole };
    }
    const { magnitude, type, kana, fickle, count } = star;
    return {
      title: kana && kana !== designation(star) ? `${kana} (${designation(star)})` : designation(star),
      facts: [magnitudeText(magnitude), farText(star), type && `スペクトル ${type}`].filter(Boolean).join(' '),
      spot: `赤経 ${equatorialText(star.way).replace(' ', ' 赤緯 ')}`,
      note: [pole, fickle ? FICKLE : count > 1 ? `${count}${CLOSE}` : ''].filter(Boolean).join('。'),
    };
  }

  // その向きにある星座
  constellation(way: THREE.Vector3): Constellation | null {
    return this.heavens.sky?.at(this.inward(way, this.tmp)) ?? null;
  }

  // 画面での北(いる天体の、天の北極)の向き。真上から右へ回る角度
  north(way: THREE.Vector3, camera: THREE.PerspectiveCamera): number {
    const pole = this.turned(this.heavens.pole);
    const up = pole.addScaledVector(way, -pole.dot(way)).transformDirection(camera.matrixWorldInverse);
    return Math.atan2(up.x, up.y);
  }

  // ---- 空に重ねる名前。先のものほど、優先して出す ----

  // planets: ほかの惑星の名前も出すか。宇宙では、目印(HUD)が名前を示す
  names(figures: boolean, circles: boolean, planets: boolean, discs: readonly Disc[], lit: Constellation | null): SkyName[] {
    const { sky, wanderers, pole } = this.heavens;
    const out: SkyName[] = [];
    const turn = this.heavens.group.quaternion;
    const put = (title: string, look: SkyName['look'], way: THREE.Vector3, off = -1) => out.push({ title, look, off, way: (at) => at.copy(way).applyQuaternion(turn) });
    if (figures) {
      for (const { name, way, half, marked } of discs) if (!marked) out.push({ title: name, look: 'planet', off: half, way: (at) => at.copy(way) });
      if (planets) for (const { kind, way, magnitude } of wanderers) if (magnitude < 8) put(BODIES[kind].name, 'planet', way, 0);
    }
    if (circles) {
      put(this.own('天の北極'), 'circle', pole, 2 * RING);
      put(this.own('天の南極'), 'circle', pole.clone().negate(), 2 * RING);
      put('銀河の中心の方向', 'circle', CENTRE, 0);
      const east = new THREE.Vector3(Math.abs(pole.x) < 0.9 ? 1 : 0, 1, 0).cross(pole).normalize();
      for (let i = 0; i < CHOICES; i++) {
        const angle = (2 * Math.PI * i) / CHOICES;
        put('黄道', 'circle', X.clone().applyAxisAngle(Z, angle + Math.PI / CHOICES));
        put(this.own('天の赤道'), 'circle', east.clone().applyAxisAngle(pole, angle));
      }
    }
    if (figures && sky) {
      const from = (least: number) => sky.stars.findIndex(({ magnitude }) => magnitude >= least); // 明るい順に並んでいる
      const name = ({ home, kana, mark, fickle, magnitude, way }: Star) => {
        if (fickle) return;
        if (kana && (home === lit || magnitude < BRIGHT)) put(kana, 'star', way, 0);
        else if (home === lit && mark && !/^\d/.test(mark)) put(mark[0], 'letter', way, 0);
      };
      if (lit) for (const spot of lit.spots) put(lit.name, 'lit', spot);
      sky.stars.slice(0, from(BRIGHT)).forEach(name);
      for (const one of sky.constellations) if (one !== lit) for (const spot of one.spots) put(one.name, 'figure', spot);
      sky.stars.slice(from(BRIGHT), from(LETTER)).forEach(name);
    }
    return out;
  }

  // ---- 検索 ----

  // 読み込みが済むまでは、空
  get all(): readonly Find[] {
    const { heavens, heavens: { sky, home, wanderers } } = this;
    const base = homeOf(home);
    if (sky && base !== this.found) {
      this.found = base;
      const called = (key: string | number) => CALLED[key]?.split(' ') ?? [];
      const body = (name: string, latin: string, way: () => THREE.Vector3, also: string[] = []): Find => ({ words: name, also: [latin, ...also], name, listed: true, way });
      const near: BodyKind[] = [base, ...SYSTEMS[base]];
      const numbers = new Map(sky.stars.map((star) => [star.id, star.way]));
      this.finds = [
        body('太陽', 'Sun', () => this.turned(heavens.sunward)),
        ...near.map((kind) => body(BODIES[kind].name, BODIES[kind].latin, () => new THREE.Vector3(0, -1, 0))),
        ...wanderers.map(({ kind }) => body(BODIES[kind].name, BODIES[kind].latin, () => this.turned(heavens.wanderers.find((one) => one.kind === kind)!.way), called(kind))),
        ...sky.constellations.map((one) => ({
          words: `${one.name} (${one.latin})`, also: [one.name, one.latin, one.id, ...[one.name.slice(0, -1), ...called(one.id)].flatMap((name) => [name, `${name}座`])],
          name: one.name, listed: true, way: () => this.turned(one.spots[0]),
        })),
        ...GROUPS.map(({ name, latin, also, stars }) => {
          const middle = stars.reduce((sum, id) => sum.add(numbers.get(id)!), new THREE.Vector3()).normalize();
          return { words: `${name} (${latin})`, also: [name, latin, ...also.split(' ')], name, listed: true, way: () => this.turned(middle) };
        }),
        ...sky.stars.map((star) => ({
          words: star.kana ? `${star.kana} (${star.name})` : designation(star), also: [star.kana, star.name, designation(star), `HR ${star.id}`, star.mark && `${star.mark} ${star.home.id}`, ...called(star.id)],
          name: starName(star), listed: star.kana !== '', way: () => this.turned(star.way),
        })),
      ];
    }
    return this.finds;
  }
}
