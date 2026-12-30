export const CANVAS_WIDTH = 1280;
export const CANVAS_HEIGHT = 800;
export const MAX_SIZE = 64;
/** 1つの操作に入れられる点の数 */
export const MAX_POINTS = 256;
export const MAX_NAME_LENGTH = 20;
export const MAX_CHAT_LENGTH = 500;
export const MAX_MEMBERS = 30;
export const HEARTBEAT_INTERVAL = 10_000;

export type Tool = 'pen' | 'eraser';

/** 単独で描ける折れ線。1本の線は、端の点を共有する複数の操作に分かれる */
export interface DrawOp {
  id: string;
  tool: Tool;
  color: string;
  size: number;
  /** 論理座標の x, y を交互に並べたもの */
  points: number[];
}

export interface SequencedOp extends DrawOp {
  /** 部屋の中で1から始まる連番 */
  seq: number;
}

export interface ChatMessage {
  id: string;
  name: string;
  text: string;
  /** サーバーが受理した時刻（UNIX時間、ミリ秒） */
  at: number;
}

export type ClientMessage =
  | { type: 'join'; room: string; name: string }
  | { type: 'draw'; op: DrawOp }
  | { type: 'chat'; id: string; text: string };

export type ServerMessage =
  | { type: 'welcome'; ops: SequencedOp[]; chats: ChatMessage[] }
  | { type: 'draw'; op: SequencedOp }
  | { type: 'chat'; chat: ChatMessage }
  /** 操作か発言を1つ断った。接続は続く */
  | { type: 'rejected'; id: string; reason: string }
  /** 接続を断った。この後に切断する */
  | { type: 'refused'; reason: string }
  | { type: 'heartbeat' };

export function clampX(x: number): number {
  return clampCoordinate(x, CANVAS_WIDTH);
}

export function clampY(y: number): number {
  return clampCoordinate(y, CANVAS_HEIGHT);
}

/** キャンバスの外へ出た線の向きを保つため、外側にも1枚分の余白を認める */
function clampCoordinate(value: number, length: number): number {
  return Math.min(Math.max(value, -length), length * 2);
}

export function isRoomId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,64}$/.test(value);
}

function isMessageId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,40}$/.test(value);
}

function parseText(value: unknown, maxLength: number): string | null {
  // 文字数を数える前に長さで断り、大きな入力を展開しない
  if (typeof value !== 'string' || value.length > maxLength * 2) return null;
  const text = value.trim();
  return text !== '' && [...text].length <= maxLength ? text : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isPoints(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    value.length <= MAX_POINTS * 2 &&
    value.length % 2 === 0 &&
    value.every((v, i) => typeof v === 'number' && v === (i % 2 === 0 ? clampX(v) : clampY(v)))
  );
}

function parseDrawOp(value: unknown): DrawOp | null {
  if (!isRecord(value)) return null;
  const { id, tool, color, size, points } = value;
  if (!isMessageId(id)) return null;
  if (tool !== 'pen' && tool !== 'eraser') return null;
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/.test(color)) return null;
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > MAX_SIZE) return null;
  if (!isPoints(points)) return null;
  return { id, tool, color, size, points };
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
      return isRoomId(value.room) && name !== null ? { type: 'join', room: value.room, name } : null;
    }
    case 'draw': {
      const op = parseDrawOp(value.op);
      return op && { type: 'draw', op };
    }
    case 'chat': {
      const text = parseText(value.text, MAX_CHAT_LENGTH);
      return isMessageId(value.id) && text !== null ? { type: 'chat', id: value.id, text } : null;
    }
    default:
      return null;
  }
}
