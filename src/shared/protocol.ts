import { isId, isPoints, isRecord, parseOp, parseStrokeStyle } from './op.ts';
import type { LineStyle, Op, PictureOp } from './op.ts';
import type { LayerState } from './picture.ts';

export const MAX_NAME_LENGTH = 20;
export const MAX_TITLE_LENGTH = 30;
export const MAX_CHAT_LENGTH = 500;
export const MAX_PASSWORD_LENGTH = 100;
export const MAX_MEMBERS = 30;
/** 途中の線を1回に送る点の数 */
export const MAX_LIVE_POINTS = 256;
/** 部屋全体で取り消せる操作の数。サーバーと全員が、少なくともこの数の操作を焼き込まずに持つ */
export const WINDOW = 400;
export const HEARTBEAT_INTERVAL = 10_000;

export interface ChatMessage {
  id: string;
  name: string;
  text: string;
  /** サーバーが受理した時刻（UNIX時間、ミリ秒） */
  at: number;
  /** 発言した人の、部屋の中での番号 */
  by: number;
  /** 運営者の発言か */
  admin: boolean;
}

/** 参加者全員に見せる、部屋にいる人 */
export interface MemberInfo {
  /** 部屋の中での番号 */
  by: number;
  name: string;
  admin: boolean;
}

/** 運営者に見せる、部屋にいる人と、描くか発言した人 */
export interface PersonInfo extends MemberInfo {
  online: boolean;
  /** 直近の `WINDOW` 回のうち、この人が描いて残っている数 */
  drawn: number;
  /** 最後に描いた時刻（UNIX時間、ミリ秒）。描いていなければ0 */
  drewAt: number;
}

/** 部屋を作るときに決めること */
export interface RoomSettings {
  /** 部屋の名前。付けなければ空 */
  title: string;
  /** トップページの一覧に出すか */
  listed: boolean;
}

/** トップページの一覧に出す部屋。誰でも読める */
export interface ListedRoom {
  title: string;
  id: string;
  members: number;
}

/** 管理画面に出す部屋 */
export interface RoomInfo extends ListedRoom {
  listed: boolean;
  /** これまでの操作の数 */
  ops: number;
  chats: number;
}

export interface BanInfo {
  address: string;
  /** 追い出したときの表示名と部屋 */
  name: string;
  room: string;
  /** 終わる時刻（UNIX時間、ミリ秒） */
  until: number;
}

export interface Report {
  id: number;
  at: number;
  room: string;
  /** 通報した人の表示名と、部屋の中での番号 */
  name: string;
  by: number;
  text: string;
}

/** 引いている途中の線の続き。`style` は最初の1回だけ付ける */
export interface LiveMessage {
  type: 'live';
  id: string;
  style?: LineStyle;
  points: number[];
}

/** サーバーが古い操作を焼き込んだ絵 */
export interface BakedPicture {
  state: LayerState;
  /** `pixels` に入っているレイヤーのID */
  layers: string[];
  /** レイヤーのRGBAを `layers` の順につなぎ、圧縮してBase64にしたもの */
  pixels: string;
}

/** 入室時に渡す、焼き込んでいない操作 */
export interface HistoryEntry {
  op: PictureOp;
  /** 取り消されていないか */
  active: boolean;
  /** 受け取る人の操作か */
  mine: boolean;
}

export type ClientMessage =
  /** `session` は、入り直しても自分の操作を取り消せるようにする合言葉、`password` は運営者の合言葉（運営者でなければ空）。他の人には送らない。部屋の設定は、部屋を新しく作るときだけ使う */
  | { type: 'join'; room: string; name: string; session: string; password: string } & RoomSettings
  | { type: 'op'; op: Op }
  | LiveMessage
  | { type: 'chat'; id: string; text: string }
  /** 絵を端末に保存した */
  | { type: 'saved' }
  | { type: 'report'; text: string }
  /** 入室せずに、管理画面を使う */
  | { type: 'admin'; password: string }
  /** ここから下は、運営者だけが送れる */
  | { type: 'people' }
  /** `erase` なら、その人の絵と発言も消す */
  | { type: 'ban'; by: number; erase: boolean }
  | { type: 'removeChat'; id: string }
  | { type: 'overview' }
  | { type: 'closeRoom'; room: string }
  | { type: 'unban'; address: string }
  | { type: 'dismissReport'; id: number };

export type ServerMessage =
  /** `baked` に `entries` の有効な操作を順に適用すると今の絵になる。`seq` は最後の操作の連番、`you` は受け取る人の番号 */
  | RoomSettings & {
    type: 'welcome'; seq: number; baked: BakedPicture | null; entries: HistoryEntry[]; chats: ChatMessage[];
    you: number; members: MemberInfo[]; admin: boolean; moderated: boolean;
  }
  /** 部屋にいる人が変わった */
  | { type: 'members'; members: MemberInfo[] }
  | { type: 'op'; seq: number; op: Op }
  | LiveMessage
  /** 途中の線が、確定せずに終わった */
  | { type: 'cancel'; id: string }
  | { type: 'chat'; chat: ChatMessage }
  | { type: 'chatRemoved'; id: string }
  /** 部屋の人が、絵を端末に保存した */
  | { type: 'saved'; member: MemberInfo }
  /** 1人の発言をすべて消した。絵は `undo` の操作で消す */
  | { type: 'erased'; by: number }
  | { type: 'people'; people: PersonInfo[] }
  | { type: 'overview'; rooms: RoomInfo[]; bans: BanInfo[]; reports: Report[] }
  /** 画面に少しの間だけ出す知らせ */
  | { type: 'notice'; text: string }
  /** 操作か発言を1つ断った。接続は続く */
  | { type: 'rejected'; id: string; reason: string }
  /** 接続を断った。この後に切断する。`needsPassword` は、運営者の正しい合言葉が要ることを表す */
  | { type: 'refused'; reason: string; needsPassword?: boolean }
  | { type: 'heartbeat' };

export function isRoomId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,64}$/.test(value);
}

function isPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_PASSWORD_LENGTH;
}

function parseText(value: unknown, maxLength: number): string | null {
  // 文字数を数える前に長さで断り、大きな入力を展開しない
  if (typeof value !== 'string' || value.length > maxLength * 2) return null;
  const text = value.trim();
  return text !== '' && [...text].length <= maxLength ? text : null;
}

/** 受信した文字列を検証する。決めた形でなければ null を返す */
export function parseClientMessage(raw: string): ClientMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  switch (value.type) {
    case 'join': {
      const name = parseText(value.name, MAX_NAME_LENGTH);
      const { room, session, password, listed } = value;
      const title = value.title === '' ? '' : parseText(value.title, MAX_TITLE_LENGTH);
      if (!isPassword(password) || title === null || typeof listed !== 'boolean') return null;
      return isRoomId(room) && name !== null && isId(session) ? { type: 'join', room, name, session, password, title, listed } : null;
    }
    case 'op': {
      const op = parseOp(value.op);
      return op && { type: 'op', op };
    }
    case 'live': {
      const { id, points } = value;
      if (!isId(id) || !isPoints(points, MAX_LIVE_POINTS)) return null;
      if (value.style === undefined) return { type: 'live', id, points };
      const style = parseStrokeStyle(value.style);
      return style && { type: 'live', id, style, points };
    }
    case 'chat': {
      const text = parseText(value.text, MAX_CHAT_LENGTH);
      return isId(value.id) && text !== null ? { type: 'chat', id: value.id, text } : null;
    }
    case 'saved':
      return { type: 'saved' };
    case 'people':
      return { type: 'people' };
    case 'ban': {
      const { by, erase } = value;
      return Number.isSafeInteger(by) && typeof erase === 'boolean' ? { type: 'ban', by: by as number, erase } : null;
    }
    case 'removeChat':
      return isId(value.id) ? { type: 'removeChat', id: value.id } : null;
    case 'report': {
      const text = parseText(value.text, MAX_CHAT_LENGTH);
      return text === null ? null : { type: 'report', text };
    }
    case 'admin':
      return isPassword(value.password) ? { type: 'admin', password: value.password } : null;
    case 'overview':
      return { type: 'overview' };
    case 'closeRoom':
      return isRoomId(value.room) ? { type: 'closeRoom', room: value.room } : null;
    case 'unban':
      return typeof value.address === 'string' ? { type: 'unban', address: value.address } : null;
    case 'dismissReport':
      return Number.isSafeInteger(value.id) ? { type: 'dismissReport', id: value.id as number } : null;
    default:
      return null;
  }
}
