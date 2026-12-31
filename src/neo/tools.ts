/** ツールの番号。保管ペンにも記録するので、割り当てた番号は変えず、新しいツールは末尾に足す。 */
export const PENCIL = 0;
export const WATER = 1;
export const AIRBRUSH = 2;
export const PEN = 3;
export const EIN = 4;
export const MOSAIC = 5;
export const DODGE = 6;
export const BURN = 7;
export const BLUR = 8;
export const TEXT = 9;
export const MERGE = 10;
export const COPY = 11;
export const FLIP_HORIZONTAL = 12;
export const FLIP_VERTICAL = 13;
export const ROTATE = 14;
export const ERASER = 15;
export const SOFT_ERASER = 16;
export const RECT_ERASER = 17;
export const CLEAR = 18;

/**
 * `draw` は描画方法（`FREEHAND`〜`FILL`）の初期値。null は描画方法なし。
 * `alpha` は不透明度（0〜255）、`size` はサイズ（0〜`maxSize`）。
 */
export interface Tool {
  /** `src/tools.ts` の番号 */
  id: number;
  draw: number | null;
  alpha: number;
  size: number;
  maxSize: number;
}

export const FREEHAND = 0;
export const CURVE = 1;
export const LINE = 2;
export const BEZIER = 3;
export const RECT = 4;
export const RECT_OUTLINE = 5;
export const OVAL = 6;
export const OVAL_OUTLINE = 7;
export const FILL = 8;

/** 図形の線幅の上限。筆の先は、ツールごとの上限までしか無い */
const SHAPE_MAX_SIZE = 254;
/** 初めから図形を使うツールの、筆の先の上限 */
const BRUSH_MAX_SIZE = 22;

export const TOOL_GROUPS: readonly (readonly Tool[])[] = [
  [
    { id: PENCIL, draw: FREEHAND, alpha: 255, size: 0, maxSize: 22 },
    { id: WATER, draw: FREEHAND, alpha: 180, size: 12, maxSize: 17 },
    { id: AIRBRUSH, draw: FREEHAND, alpha: 64, size: 12, maxSize: 17 },
    { id: PEN, draw: CURVE, alpha: 120, size: 1, maxSize: 31 },
    { id: EIN, draw: FREEHAND, alpha: 164, size: 0, maxSize: 7 },
    { id: MOSAIC, draw: FREEHAND, alpha: 50, size: 0, maxSize: 22 },
  ],
  [
    { id: DODGE, draw: FREEHAND, alpha: 64, size: 12, maxSize: 17 },
    { id: BURN, draw: FREEHAND, alpha: 64, size: 12, maxSize: 17 },
    { id: BLUR, draw: FREEHAND, alpha: 128, size: 10, maxSize: 22 },
    { id: TEXT, draw: FILL, alpha: 255, size: 10, maxSize: 254 },
    { id: MERGE, draw: RECT, alpha: 255, size: 0, maxSize: 254 },
  ],
  [
    { id: COPY, draw: RECT, alpha: 255, size: 0, maxSize: 22 },
    { id: FLIP_HORIZONTAL, draw: RECT, alpha: 255, size: 0, maxSize: 254 },
    { id: FLIP_VERTICAL, draw: RECT, alpha: 255, size: 0, maxSize: 254 },
    { id: ROTATE, draw: RECT, alpha: 255, size: 0, maxSize: 254 },
  ],
  [
    { id: ERASER, draw: FREEHAND, alpha: 255, size: 13, maxSize: 22 },
    { id: SOFT_ERASER, draw: FREEHAND, alpha: 255, size: 13, maxSize: 17 },
    { id: RECT_ERASER, draw: RECT, alpha: 255, size: 0, maxSize: 254 },
    { id: CLEAR, draw: null, alpha: 255, size: 0, maxSize: 22 },
  ],
];

/** 番号 `id` のツールの、起動時の設定 */
export const baseTool = (id: number): Tool | undefined => TOOL_GROUPS.flat().find((tool) => tool.id === id);

/** 描画方法に `draw` を選んだときのサイズの上限。`base` はツールの起動時の設定。 */
export const maxSizeFor = ({ id, maxSize }: Tool, draw: number | null): number => {
  // ABC のサイズは文字の大きさで、描画方法によらない
  if (id === TEXT || draw === null) return maxSize;
  if (draw >= RECT && draw <= OVAL_OUTLINE) return SHAPE_MAX_SIZE;
  return maxSize === SHAPE_MAX_SIZE ? BRUSH_MAX_SIZE : maxSize;
};
