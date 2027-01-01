import { isBlendMode, MAX_LAYER_ALPHA } from '../neo/blend.ts';
import type { BlendMode } from '../neo/blend.ts';
import type { Rect } from '../neo/brush.ts';
import { SHAPE_EFFECT_TOOLS } from '../neo/shape-effects.ts';
import { BRUSHES } from '../neo/stroke.ts';
import type { Mask, StrokeStyle } from '../neo/stroke.ts';
import { TEXTURE_COUNT } from '../neo/texture.ts';
import {
  AIRBRUSH, EIN, ERASER, FLIP_HORIZONTAL, FLIP_VERTICAL, LINE, OVAL_OUTLINE, PEN, PENCIL, RECT, RECT_ERASER, ROTATE,
  SOFT_ERASER, WATER, baseTool, maxSizeFor,
} from '../neo/tools.ts';

export const CANVAS_WIDTH = 1920;
export const CANVAS_HEIGHT = 1200;
export const MAX_LAYERS = 10;
/** 1本の線の点の数 */
export const MAX_POINTS = 5000;
export const MAX_LAYER_NAME_LENGTH = 40;
/** 字形の区間の数 */
const MAX_TEXT_RUNS = 10_000;

/** 四角や塗潰しで塗る・消すツール */
export const FILL_TOOLS: ReadonlySet<number> = new Set([PENCIL, AIRBRUSH, PEN, EIN]);
export const FLOOD_TOOLS: ReadonlySet<number> = new Set([PENCIL, AIRBRUSH]);
export const ERASE_TOOLS: ReadonlySet<number> = new Set([ERASER, SOFT_ERASER, RECT_ERASER]);
export const TRANSFORM_TOOLS: ReadonlySet<number> = new Set([FLIP_HORIZONTAL, FLIP_VERTICAL, ROTATE]);

/** 線の描き方と、描く先 */
export interface LineStyle extends StrokeStyle {
  layer: string;
  texture: number;
}

export type StrokeOp = { type: 'stroke'; id: string; points: number[] } & LineStyle;

/** 絵やレイヤーを変える1回の操作。全員が同じ順序で適用する */
export type PictureOp =
  /** `points` は通った位置の x, y を交互に並べたもの */
  | StrokeOp
  /** 四角・楕円の塗り、消去、効果 */
  | ({ type: 'shape'; id: string; rect: Rect } & LineStyle)
  /** 同じ色がつながる範囲を、ツールの重ね方で塗る・消す */
  | { type: 'flood'; id: string; layer: string; tool: number; color: string; alpha: number; texture: number; x: number; y: number }
  /** 同じ色がつながる範囲を、下の色と混ぜずに置き換える */
  | { type: 'replace'; id: string; layer: string; color: string; alpha: number; texture: number; x: number; y: number }
  /** `runs` は `rect` の左上から行順に、描かない画素と描く画素の数を交互に並べたもの */
  | { type: 'text'; id: string; layer: string; color: string; alpha: number; mask: Mask | null; texture: number; rect: Rect; runs: number[] }
  /** 反転と回転 */
  | { type: 'transform'; id: string; layer: string; tool: number; rect: Rect }
  /** `rect` の絵を、左上が (x, y) になるように `target` へ写す */
  | { type: 'copy'; id: string; layer: string; target: string; rect: Rect; x: number; y: number }
  | { type: 'clear'; id: string }
  /** `rect` の中を `layer` にまとめる */
  | { type: 'merge'; id: string; layer: string; rect: Rect }
  /** 表示中のレイヤーを `layer` にまとめる */
  | { type: 'mergeVisible'; id: string; layer: string }
  /** `layer` を `target` にまとめる */
  | { type: 'mergeLayers'; id: string; layer: string; target: string }
  | { type: 'alpha'; id: string; layer: string; alpha: number }
  /** `layer` を `target` の位置へ移す */
  | { type: 'move'; id: string; layer: string; target: string }
  /** 作るレイヤーは、操作のIDで呼ぶ */
  | { type: 'add'; id: string }
  | { type: 'remove'; id: string; layer: string }
  | { type: 'property'; id: string; layer: string; name: string; mode: BlendMode };

export type Op =
  | PictureOp
  /** `target` の操作を取り消す・やり直す */
  | { type: 'undo'; id: string; target: string }
  | { type: 'redo'; id: string; target: string };

/** 取り消せる操作か。レイヤーの追加・削除・名前と合成方法の変更は取り消せない */
export function isUndoable({ type }: Op): boolean {
  return !['add', 'remove', 'property', 'undo', 'redo'].includes(type);
}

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

/** 1本の線の延べの長さ（ドット）の上限。最も太い筆でも、計算が1秒ほどで終わるようにする */
export function maxStrokeLength(tool: number): number {
  return tool === WATER ? 10_000 : 30_000;
}

/** 縦横の大きい方で数えた、2点の間のドット数 */
export function stepsBetween(x0: number, y0: number, x1: number, y1: number): number {
  return Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** 操作・発言・レイヤーのID */
export function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,40}$/.test(value);
}

function isInteger(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
}

function isColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value);
}

const isX = (value: unknown) => isInteger(value, -CANVAS_WIDTH, CANVAS_WIDTH * 2);
const isY = (value: unknown) => isInteger(value, -CANVAS_HEIGHT, CANVAS_HEIGHT * 2);

export function isPoints(value: unknown, maxPoints: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    value.length <= maxPoints * 2 &&
    value.length % 2 === 0 &&
    value.every((v, i) => (i % 2 === 0 ? isX(v) : isY(v)))
  );
}

function strokeLength(points: readonly number[]): number {
  let length = 0;
  for (let i = 2; i < points.length; i += 2) {
    length += stepsBetween(points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!);
  }
  return length;
}

function parseRect(value: unknown): Rect | null {
  if (!isRecord(value)) return null;
  const { left, top, right, bottom } = value;
  if (!isInteger(right, 1, CANVAS_WIDTH) || !isInteger(bottom, 1, CANVAS_HEIGHT)) return null;
  if (!isInteger(left, 0, right - 1) || !isInteger(top, 0, bottom - 1)) return null;
  return { left, top, right, bottom };
}

/** マスクが正しくなければ undefined を返す */
function parseMask(value: unknown): Mask | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || !isColor(value.color) || typeof value.reverse !== 'boolean') return undefined;
  return { color: value.color, reverse: value.reverse };
}

function parseStyle(value: Record<string, unknown>, minDraw: number, maxDraw: number): LineStyle | null {
  const { layer, tool, draw, color, alpha, size, texture } = value;
  const base = typeof tool === 'number' ? baseTool(tool) : undefined;
  const mask = parseMask(value.mask);
  if (!base || mask === undefined || !isId(layer) || !isInteger(draw, minDraw, maxDraw) || !isColor(color)) return null;
  if (!isInteger(alpha, 0, 255) || !isInteger(size, 0, maxSizeFor(base, draw)) || !isInteger(texture, 0, TEXTURE_COUNT)) return null;
  return { layer, tool: base.id, draw, color, alpha, size, mask, texture };
}

/** 手書き・曲線・直線の描き方を検証する */
export function parseStrokeStyle(value: unknown): LineStyle | null {
  const style = isRecord(value) ? parseStyle(value, 0, LINE) : null;
  return style && style.tool in BRUSHES ? style : null;
}

/** 受信した操作を検証し、決めた項目だけを写す。正しくなければ null を返す */
export function parseOp(value: unknown): Op | null {
  if (!isRecord(value) || !isId(value.id)) return null;
  const { type, id, layer, target, color, alpha, texture, x, y, tool } = value;
  if (type === 'clear' || type === 'add') return { type, id };
  if (type === 'undo' || type === 'redo') return isId(target) ? { type, id, target } : null;
  if (!isId(layer)) return null;

  switch (type) {
    case 'stroke': {
      const { points } = value;
      const style = parseStrokeStyle(value);
      if (!style || !isPoints(points, MAX_POINTS) || strokeLength(points) > maxStrokeLength(style.tool)) return null;
      return { type, id, ...style, points };
    }
    case 'shape': {
      const style = parseStyle(value, RECT, OVAL_OUTLINE);
      const rect = parseRect(value.rect);
      if (!style || !rect) return null;
      if (!FILL_TOOLS.has(style.tool) && !ERASE_TOOLS.has(style.tool) && !SHAPE_EFFECT_TOOLS.has(style.tool)) return null;
      return { type, id, ...style, rect };
    }
    case 'flood':
    case 'replace': {
      if (!isColor(color) || !isInteger(alpha, 0, 255) || !isInteger(texture, 0, TEXTURE_COUNT)) return null;
      if (!isInteger(x, 0, CANVAS_WIDTH - 1) || !isInteger(y, 0, CANVAS_HEIGHT - 1)) return null;
      if (type === 'replace') return { type, id, layer, color, alpha, texture, x, y };
      if (typeof tool !== 'number' || (!FLOOD_TOOLS.has(tool) && !ERASE_TOOLS.has(tool))) return null;
      return { type, id, layer, tool, color, alpha, texture, x, y };
    }
    case 'text': {
      const { runs } = value;
      const mask = parseMask(value.mask);
      const rect = parseRect(value.rect);
      if (!rect || mask === undefined || !isColor(color) || !isInteger(alpha, 0, 255) || !isInteger(texture, 0, TEXTURE_COUNT)) return null;
      const area = (rect.right - rect.left) * (rect.bottom - rect.top);
      if (!Array.isArray(runs) || runs.length > MAX_TEXT_RUNS || !runs.every((run) => isInteger(run, 0, area))) return null;
      if (runs.reduce((sum: number, run: number) => sum + run, 0) > area) return null;
      return { type, id, layer, color, alpha, mask, texture, rect, runs };
    }
    case 'transform': {
      const rect = parseRect(value.rect);
      return rect && typeof tool === 'number' && TRANSFORM_TOOLS.has(tool) ? { type, id, layer, tool, rect } : null;
    }
    case 'copy': {
      const rect = parseRect(value.rect);
      if (!rect || !isId(target) || !isX(x) || !isY(y)) return null;
      return { type, id, layer, target, rect, x: x as number, y: y as number };
    }
    case 'merge': {
      const rect = parseRect(value.rect);
      return rect && { type, id, layer, rect };
    }
    case 'mergeLayers':
    case 'move':
      return isId(target) && target !== layer ? { type, id, layer, target } : null;
    case 'mergeVisible':
    case 'remove':
      return { type, id, layer };
    case 'alpha':
      return isInteger(alpha, 0, MAX_LAYER_ALPHA) ? { type, id, layer, alpha } : null;
    case 'property': {
      const { name, mode } = value;
      if (typeof name !== 'string' || name.length > MAX_LAYER_NAME_LENGTH || !isBlendMode(mode)) return null;
      return { type, id, layer, name, mode };
    }
    default:
      return null;
  }
}
