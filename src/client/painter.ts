import { createBezierTool } from '../neo/bezier.ts';
import type { BezierTool } from '../neo/bezier.ts';
import { cutPixels } from '../neo/brush.ts';
import type { Rect } from '../neo/brush.ts';
import { createCopyTool } from '../neo/copy-tool.ts';
import type { CopyTool } from '../neo/copy-tool.ts';
import { trackPointer } from '../neo/drag.ts';
import { messages } from '../neo/i18n.ts';
import { createLinePreview } from '../neo/line.ts';
import type { LinePreview } from '../neo/line.ts';
import { createRectangleSelection } from '../neo/rectangle-selection.ts';
import type { RectangleSelection } from '../neo/rectangle-selection.ts';
import { SHAPE_EFFECT_TOOLS } from '../neo/shape-effects.ts';
import { BRUSHES } from '../neo/stroke.ts';
import { rgb } from '../neo/surface.ts';
import { createTextInput, rasterizeText } from '../neo/text.ts';
import type { TextInput } from '../neo/text.ts';
import type { Toolbar } from '../neo/toolbar.ts';
import { BEZIER, CLEAR, COPY, FILL, FREEHAND, LINE, MERGE, OVAL, OVAL_OUTLINE, RECT, RECT_OUTLINE, TEXT } from '../neo/tools.ts';
import {
  CANVAS_HEIGHT, CANVAS_WIDTH, ERASE_TOOLS, FILL_TOOLS, FLOOD_TOOLS, MAX_POINTS, TRANSFORM_TOOLS,
  clampX, clampY, maxStrokeLength, stepsBetween,
} from '../shared/op.ts';
import type { LineStyle } from '../shared/op.ts';
import type { Board } from './board.ts';

/** まとめて届いた途中の位置のうち、前後の位置からこれ以上離れたものだけを線に使う（縦横のドット数） */
const MIN_PASSED = 12;

interface Stroke {
  pointerId: number;
  /** 描いている線。直線は離すまで描かないので持たない */
  id?: string;
  style: LineStyle;
  points: number[];
  length: number;
}

/** キャンバスへのポインタ操作を、選択中のツールの操作に変える。描いている線を終える関数を返す */
export function setUpPainter(canvas: HTMLCanvasElement, container: HTMLElement, toolbar: Toolbar, board: Board): () => void {
  let stroke: Stroke | undefined;
  let linePreview: LinePreview | undefined;
  let selection: RectangleSelection | undefined;
  let copyTool: CopyTool | undefined;
  let copySource = { layer: '', rect: { left: 0, top: 0, right: 0, bottom: 0 } };
  let textInput: TextInput | undefined;
  let textContext: CanvasRenderingContext2D | null = null;
  let bezierTool: BezierTool | undefined;

  const layer = () => toolbar.layers.current().id;
  const position = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    // 画面上の大きさとの比で、拡大・縮小を戻す
    const scale = rect.width / CANVAS_WIDTH;
    return [
      clampX(Math.floor((event.clientX - rect.left) / scale)),
      clampY(Math.floor((event.clientY - rect.top) / scale)),
    ] as const;
  };
  /** 選択中のツールで、描画方法 `draw` で描くときの描き方 */
  const styleOf = (draw: number): LineStyle => {
    const { id, alpha, size } = toolbar.tool();
    return { layer: layer(), tool: id, draw, color: toolbar.color(), alpha, size, mask: toolbar.mask(), texture: toolbar.texture() };
  };

  function startStroke(pointerId: number, style: LineStyle, x: number, y: number): void {
    stroke = { pointerId, style, points: [x, y], length: 0 };
    if (style.draw === LINE) return;
    stroke.id = board.beginStroke(style);
    board.extendStroke(stroke.id, [x, y]);
  }

  function finishStroke(): void {
    if (!stroke) return;
    const { id, style, points } = stroke;
    stroke = undefined;
    linePreview?.hide();
    if (id !== undefined) board.finishStroke(id, style, points);
    // 直線は両端だけで決まる
    else if (points.length > 2) board.submit({ type: 'stroke', ...style, points: [...points.slice(0, 2), ...points.slice(-2)] });
  }

  /** 線を (x, y) まで伸ばす */
  function strokeTo(x: number, y: number): void {
    if (!stroke) return;
    const { id, pointerId, style, points } = stroke;
    if (id === undefined) {
      stroke.points = [points[0]!, points[1]!, x, y];
      (linePreview ??= createLinePreview(canvas)).show([[points[0]!, points[1]!, x, y]], rgb(style.color));
      return;
    }
    const [x0, y0] = [points.at(-2)!, points.at(-1)!];
    const steps = stepsBetween(x0, y0, x, y);
    if (points.length >= MAX_POINTS * 2 || stroke.length + steps > maxStrokeLength(style.tool)) {
      // 1つの操作の上限に達したら、続きを次の線にする
      finishStroke();
      startStroke(pointerId, style, x0, y0);
      strokeTo(x, y);
      return;
    }
    points.push(x, y);
    stroke.length += steps;
    board.extendStroke(id, [x, y]);
  }

  function move(event: PointerEvent): void {
    if (stroke?.pointerId !== event.pointerId) return;
    const [x, y] = position(event);
    const isApart = (px: number, py: number) =>
      stepsBetween(px, py, stroke!.points.at(-2)!, stroke!.points.at(-1)!) >= MIN_PASSED && stepsBetween(px, py, x, y) >= MIN_PASSED;
    // 速く動かすと、途中の位置はまとめて届く（LANのHTTPでは取り出せない）
    for (const passed of event.getCoalescedEvents?.() ?? []) {
      const [px, py] = position(passed);
      if (isApart(px, py)) strokeTo(px, py);
    }
    if (x !== stroke.points.at(-2) || y !== stroke.points.at(-1)) strokeTo(x, y);
  }

  /** ポインタの位置に表示している色を、現在の色にする */
  function pickColor(event: PointerEvent): void {
    const [x, y] = position(event);
    if (x < 0 || y < 0 || x >= CANVAS_WIDTH || y >= CANVAS_HEIGHT) return;
    const index = (y * CANVAS_WIDTH + x) * 4;
    toolbar.pickColor(board.display[index]!, board.display[index + 1]!, board.display[index + 2]!);
  }

  /** 今のツールと描画方法が、ドラッグで四角い範囲を決めるものか */
  function enclosesArea(): boolean {
    if (toolbar.filling()) return false;
    const { id, draw } = toolbar.tool();
    if (TRANSFORM_TOOLS.has(id)) return draw !== FILL;
    const rectangle = draw === RECT || draw === RECT_OUTLINE;
    if (id === COPY || id === MERGE) return rectangle;
    return (rectangle || draw === OVAL || draw === OVAL_OUTLINE)
      && (FILL_TOOLS.has(id) || ERASE_TOOLS.has(id) || SHAPE_EFFECT_TOOLS.has(id));
  }

  function submitArea(rect: Rect): void {
    const { id, draw } = toolbar.tool();
    if (id === MERGE) board.submit({ type: 'merge', layer: layer(), rect });
    else if (TRANSFORM_TOOLS.has(id)) board.submit({ type: 'transform', layer: layer(), tool: id, rect });
    else board.submit({ type: 'shape', ...styleOf(draw!), rect });
  }

  /** 押した所と同じ色がつながる範囲を塗る・消す */
  function submitFlood(event: PointerEvent, type: 'flood' | 'replace'): void {
    const [x, y] = position(event);
    if (x < 0 || y < 0 || x >= CANVAS_WIDTH || y >= CANVAS_HEIGHT) return;
    const { id: tool, alpha } = toolbar.tool();
    const fill = { layer: layer(), color: toolbar.color(), alpha, texture: toolbar.texture(), x, y };
    board.submit(type === 'flood' ? { type, tool, ...fill } : { type, ...fill });
  }

  function submitText(text: string, x: number, y: number): void {
    const { alpha, size } = toolbar.tool();
    textContext ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const glyph = rasterizeText(textContext, text, size, x, y, CANVAS_WIDTH, CANVAS_HEIGHT, toolbar.font());
    if (!glyph) return;
    board.submit({
      type: 'text', layer: layer(), color: toolbar.color(), alpha, mask: toolbar.mask(), texture: toolbar.texture(),
      rect: glyph.rect, runs: toRuns(glyph.mask.data),
    });
  }

  function startCopy(event: PointerEvent): void {
    if (!enclosesArea()) {
      copyTool?.cancel();
      return;
    }
    copyTool ??= createCopyTool(canvas, position, (rect) => {
      copySource = { layer: layer(), rect };
      const width = rect.right - rect.left;
      const data = board.pixels(copySource.layer);
      return data ? new ImageData(cutPixels(data, CANVAS_WIDTH, rect), width) : new ImageData(width, rect.bottom - rect.top);
    }, (_image, x, y) => board.submit({ type: 'copy', ...copySource, target: layer(), x, y }));
    copyTool.start(event);
  }

  function startBezier(event: PointerEvent): void {
    bezierTool ??= createBezierTool(
      canvas, position, (linePreview ??= createLinePreview(canvas)), () => rgb(toolbar.color()),
      (vertices) => board.submit({
        type: 'stroke', ...styleOf(FREEHAND), points: vertices.flatMap(([x, y]) => [clampX(x), clampY(y)]),
      }),
    );
    bezierTool.down(event);
  }

  toolbar.onToolChange = () => {
    textInput?.cancel();
    selection?.cancel();
    copyTool?.cancel();
    bezierTool?.cancel();
  };
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  // 絵の隅まで囲めるよう、背景を押したときもキャンバスを押したことにする
  container.addEventListener('pointerdown', (event) => {
    if (event.target !== container || event.button !== 0 || !enclosesArea()) return;
    canvas.setPointerCapture(event.pointerId);
    canvas.dispatchEvent(new PointerEvent(event.type, event));
  });
  container.addEventListener('touchstart', (event) => {
    // 囲んでいる間に、ページをスクロールさせない
    if (event.target === container && enclosesArea()) event.preventDefault();
  }, { passive: false });

  canvas.addEventListener('pointerdown', (event) => {
    // 線を描いている間に触れた別の指は無視する
    if (stroke) return;
    const tool = toolbar.tool();
    if (event.button === 2 && tool.id !== COPY) {
      pickColor(event);
      trackPointer(canvas, event, pickColor);
      return;
    }
    if (!board.online) return;
    const isLeft = event.button === 0;
    if (toolbar.filling()) {
      bezierTool?.cancel();
      if (isLeft) submitFlood(event, 'replace');
      return;
    }
    if (BRUSHES[tool.id] && tool.draw === BEZIER) {
      startBezier(event);
      return;
    }
    // 別の描き方に移ったら、途中のベジェを捨てる
    bezierTool?.cancel();
    if (tool.id === COPY) {
      startCopy(event);
      return;
    }
    if (!isLeft) return;
    if (tool.id === CLEAR) {
      if (window.confirm(messages().confirmClear)) board.submit({ type: 'clear' });
    } else if (tool.id === TEXT) {
      event.preventDefault();
      (textInput ??= createTextInput(canvas, submitText)).open(...position(event));
    } else if (tool.draw === FILL) {
      // 反転と傾けは、押した所によらずレイヤー全体にかける
      if (TRANSFORM_TOOLS.has(tool.id)) submitArea({ left: 0, top: 0, right: CANVAS_WIDTH, bottom: CANVAS_HEIGHT });
      else if (FLOOD_TOOLS.has(tool.id) || ERASE_TOOLS.has(tool.id)) submitFlood(event, 'flood');
    } else if (enclosesArea()) {
      (selection ??= createRectangleSelection(canvas, position, submitArea)).start(event);
    } else if (BRUSHES[tool.id] && tool.draw! <= LINE) {
      startStroke(event.pointerId, styleOf(tool.draw!), ...position(event));
      trackPointer(canvas, event, move, finishStroke);
    }
  });
  return finishStroke;
}

/** 字形を二値にし、描かない画素と描く画素の数を交互に並べる。しきい値はShiPainterNEOと同じ */
function toRuns(data: Uint8ClampedArray): number[] {
  const runs: number[] = [];
  let ink = false;
  let start = 0;
  for (let i = 0; i <= data.length / 4; i++) {
    const next = i < data.length / 4 && data[i * 4 + 3]! >= 96;
    if (next === ink) continue;
    runs.push(i - start);
    start = i;
    ink = next;
  }
  return runs;
}
