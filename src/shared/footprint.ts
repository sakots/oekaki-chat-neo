import type { Rect } from '../neo/brush.ts';
import { CURVE, ROTATE } from '../neo/tools.ts';
import { CANVAS_HEIGHT, CANVAS_WIDTH } from './op.ts';
import type { PictureOp } from './op.ts';

export const TILE = 64;
export const TILE_COLUMNS = Math.ceil(CANVAS_WIDTH / TILE);
export const TILE_ROWS = Math.ceil(CANVAS_HEIGHT / TILE);
export const TILE_COUNT = TILE_COLUMNS * TILE_ROWS;

/** 筆の半径と、筆が読む周囲（モザイクのブロックなど）を合わせた余白 */
const MARGIN = 50;

/** 操作が読み書きしうる範囲。絵の内容によらず、操作だけから決まる */
export interface Footprint {
  /** null ならすべてのレイヤー */
  layer: string | null;
  /** タイルごとに、範囲に入れば1 */
  tiles: Uint8Array;
  /** レイヤーの構成を読み書きするか */
  state: boolean;
}

export function overlaps(a: Footprint, b: Footprint): boolean {
  if (a.state && b.state) return true;
  if (a.layer !== null && b.layer !== null && a.layer !== b.layer) return false;
  return a.tiles.some((value, tile) => value === 1 && b.tiles[tile] === 1);
}

/** タイルの範囲。右端と下端はキャンバスで切る */
export function tileRect(tile: number): Rect {
  const left = (tile % TILE_COLUMNS) * TILE;
  const top = Math.floor(tile / TILE_COLUMNS) * TILE;
  return { left, top, right: Math.min(CANVAS_WIDTH, left + TILE), bottom: Math.min(CANVAS_HEIGHT, top + TILE) };
}

/** 範囲に重なるタイルを渡す */
export function forEachTile({ left, top, right, bottom }: Rect, visit: (tile: number) => void): void {
  const x0 = Math.max(0, Math.floor(left / TILE));
  const y0 = Math.max(0, Math.floor(top / TILE));
  const x1 = Math.min(TILE_COLUMNS, Math.ceil(right / TILE));
  const y1 = Math.min(TILE_ROWS, Math.ceil(bottom / TILE));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) visit(y * TILE_COLUMNS + x);
  }
}

function forEachTileAround({ left, top, right, bottom }: Rect, visit: (tile: number) => void): void {
  forEachTile({ left: left - MARGIN, top: top - MARGIN, right: right + MARGIN, bottom: bottom + MARGIN }, visit);
}

/** 線の `index` 番目の点が加わったときに、読み書きしうるタイルを渡す */
export function forEachStrokeTile(
  draw: number, points: readonly number[], index: number, visit: (tile: number) => void,
): void {
  const x1 = points[index * 2]!;
  const y1 = points[index * 2 + 1]!;
  if (draw === CURVE) {
    // 曲線は、前後2点ずつの範囲から、その1/6までしかはみ出さない
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = Math.max(0, index - 3); i <= index; i++) {
      xs.push(points[i * 2]!);
      ys.push(points[i * 2 + 1]!);
    }
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const dx = (right - left) / 6;
    const dy = (bottom - top) / 6;
    forEachTileAround({ left: left - dx, top: top - dy, right: right + dx, bottom: bottom + dy }, visit);
    return;
  }
  const x0 = points[index * 2 - 2] ?? x1;
  const y0 = points[index * 2 - 1] ?? y1;
  // 長い斜めの線は、外接する四角ではなく線に沿って数える
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) / TILE));
  for (let i = 0; i < steps; i++) {
    const ax = x0 + ((x1 - x0) * i) / steps;
    const ay = y0 + ((y1 - y0) * i) / steps;
    const bx = x0 + ((x1 - x0) * (i + 1)) / steps;
    const by = y0 + ((y1 - y0) * (i + 1)) / steps;
    forEachTileAround({ left: Math.min(ax, bx), top: Math.min(ay, by), right: Math.max(ax, bx), bottom: Math.max(ay, by) }, visit);
  }
}

export function footprintOf(op: PictureOp): Footprint {
  const tiles = new Uint8Array(TILE_COUNT);
  const mark = (tile: number) => {
    tiles[tile] = 1;
  };
  switch (op.type) {
    case 'stroke':
      for (let i = 0; i < op.points.length / 2; i++) forEachStrokeTile(op.draw, op.points, i, mark);
      return { layer: op.layer, tiles, state: false };
    case 'shape':
      forEachTileAround(op.rect, mark);
      return { layer: op.layer, tiles, state: false };
    case 'text':
      forEachTile(op.rect, mark);
      return { layer: op.layer, tiles, state: false };
    case 'transform': {
      const { left, top, right, bottom } = op.rect;
      forEachTile(op.rect, mark);
      if (op.tool === ROTATE) forEachTile({ left, top, right: left + bottom - top, bottom: top + right - left }, mark);
      return { layer: op.layer, tiles, state: false };
    }
    case 'copy': {
      const { rect, x, y } = op;
      forEachTile(rect, mark);
      forEachTile({ left: x, top: y, right: x + rect.right - rect.left, bottom: y + rect.bottom - rect.top }, mark);
      return { layer: op.layer === op.target ? op.layer : null, tiles, state: false };
    }
    case 'flood':
    case 'replace':
      return { layer: op.layer, tiles: tiles.fill(1), state: false };
    case 'clear':
      return { layer: null, tiles: tiles.fill(1), state: false };
    case 'merge':
      forEachTile(op.rect, mark);
      return { layer: null, tiles, state: true };
    case 'mergeVisible':
    case 'mergeLayers':
      return { layer: null, tiles: tiles.fill(1), state: true };
    default:
      return { layer: null, tiles, state: true };
  }
}
