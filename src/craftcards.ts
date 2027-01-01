import type { Card } from './cards';
import { BODIES } from './sky/bodies';
import type { BodyKind } from './sky/bodies';
import { SITED, crafts } from './sky/crafts';
import type { Known, Mission } from './sky/missions';
import { number, spotText } from './ui/words';

// 探査機の解説カード(FR-81)。記録(sky/missions.ts)から、初めて開くときに作る。記録を読み込むまでは、出さない

export const craftTitle = (kind: BodyKind): string => `${BODIES[kind].name}の探査`;

// 降りた所の地形に、このアプリで降りられる探査機。値は、その地表の名前
const GROUNDS: Record<string, string> = {
  'surveyor-7': 'tycho', 'apollo-15': 'hadley', 'apollo-17': 'apollo17', curiosity: 'gale', perseverance: 'jezero', 'galileo/probe': 'galileo',
};

// 位置は、出典にある桁まで書く。4桁(月では約3 m)より細かい桁は省く
export const craftSpot = ({ spot }: Mission): string =>
  spotText({ lat: spot![0], lon: spot![1] }, Math.min(4, Math.max(...spot!.map((value) => (String(value).split('.')[1] ?? '').length))));

const made = new Map<string, Card | undefined>();
export function craftCard(title: string): Card | undefined {
  if (!crafts()) return undefined;
  if (!made.has(title)) {
    const body = SITED.find((kind) => craftTitle(kind) === title);
    const one = crafts()!.MISSIONS.find(({ name, spot }) => spot && name === title);
    made.set(title, body ? about(body) : one && tell(one));
  }
  return made.get(title);
}

// 天体ごとの、探査の歩み
function about(kind: BodyKind): Card {
  const { CHRONICLE, historyOf, missionsOf, sumOf, targetOf } = crafts()!;
  const at = targetOf(kind);
  const { first, craft, tried, landed } = sumOf(at);
  const active = [...new Set(missionsOf(at).filter(({ to }) => to === 'now').map(({ name }) => name))];
  return {
    craft: kind,
    figures: [
      ['初めて訪れた年', `${first}年`], ['訪れた探査機', `${craft}機`],
      ...(tried ? [['着陸', `${tried}回のうち${landed}回成功`] as const] : []),
      ['いま調べている探査機', active.length > 1 ? `${active.length}機` : active[0] ?? 'なし'],
    ],
    text: historyOf(at),
    note: '印に照準を合わせると、その探査機の記録を読めます。印は、そのときの日時までに着いた物だけです。2027年1月1日までの記録で、打ち上げに失敗した物や、着く前に連絡が途絶えた物は、ベネラ3号のほかは入れていません。出典は、年表の一覧に、探査機ごとに出しています。',
    sources: [CHRONICLE],
  };
}

const WHERE = { orbit: '最後に落ちた所', air: '大気に入った所', land: '降りた所', hit: 'ぶつかった所', pass: '通った所' } as const;
const SURE: Record<Known, string> = {
  seen: '場所は、写真などで確かめた位置です。', radio: '場所は、電波や軌道の計算から求めた位置です。',
  said: '場所は、発表された値で、写真では確かめられていません。', aim: '場所は、目標の位置です。実際に着いた所は、分かっていません。',
};

// 探査機の記録を、カードの形にする
export function tell(one: Mission): Card {
  const { DID, dateText, deedText, sourceOf, spanText } = crafts()!;
  const { id, by, at, deed, from, also, near, sent, did, note, src, spot, known = 'seen', off } = one;
  const span = spanText(one);
  return {
    craft: at, ground: GROUNDS[id],
    figures: [
      ['国や地域', by], ['したこと', deedText(one)], [deed === 'orbit' ? '回り始めた日時' : '着いた日時', dateText(from, true)],
      ...(span ? [['調べた期間', span] as const] : []),
      ...(also ? [[deed === 'pass' ? 'そのほかに通った日' : 'その前に通った日', also.map((day) => dateText(day)).join('、')] as const] : []),
      ...(sent ? [[did?.includes('crew') ? '人がいた時間' : '値を送った時間', sent] as const] : []),
      ...(near !== undefined ? [['いちばん近い高さ', `${number(near)} km`] as const] : []),
      ...(did?.length ? [['特に', did.map((what) => DID[what]).join('、')] as const] : []),
      ...(spot ? [[WHERE[deed], craftSpot(one)] as const] : []),
    ],
    text: note, note: spot ? `${SURE[known]}${off ? `${off} kmほど、ずれているかもしれません。` : ''}` : '',
    sources: src.map(sourceOf),
  };
}
