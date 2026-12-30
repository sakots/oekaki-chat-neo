import { CANVAS_HEIGHT, CANVAS_WIDTH } from '../shared/protocol.ts';
import type { DrawOp } from '../shared/protocol.ts';

const PAPER = '#ffffff';

export function clear(context: CanvasRenderingContext2D): void {
  context.fillStyle = PAPER;
  context.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
}

/** 操作を1つ描く。仮表示・配信・履歴の再生のすべてで使う */
export function drawOp(
  context: CanvasRenderingContext2D,
  { tool, color, size, points }: Pick<DrawOp, 'tool' | 'color' | 'size'> & { points: readonly number[] },
): void {
  const [x = 0, y = 0] = points;
  const paint = tool === 'eraser' ? PAPER : color;
  context.beginPath();
  if (points.length === 2) {
    context.fillStyle = paint;
    context.arc(x, y, size / 2, 0, Math.PI * 2);
    context.fill();
    return;
  }
  context.strokeStyle = paint;
  context.lineWidth = size;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.moveTo(x, y);
  for (let i = 2; i < points.length; i += 2) context.lineTo(points[i]!, points[i + 1]!);
  context.stroke();
}
