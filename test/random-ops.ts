import { baseTool, maxSizeFor } from '../src/neo/tools.ts';
import type { PictureOp } from '../src/shared/op.ts';

/** 決まった種から、0以上 max 未満の整数を順に返す */
export function createRandom(seed: number): (max: number) => number {
  return (max) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * max);
  };
}

/** 狭い範囲に重なり合う、いろいろな操作を作る */
export function randomOp(random: (max: number) => number, id: string, layers = ['0', '1']): PictureOp {
  const pick = <T>(values: readonly T[]): T => values[random(values.length)]!;
  const layer = pick(layers);
  const color = `#${random(0x1000000).toString(16).padStart(6, '0')}`;
  const x = 100 + random(300);
  const y = 100 + random(300);
  const rect = { left: x, top: y, right: x + 1 + random(150), bottom: y + 1 + random(150) };
  const mask = random(6) === 0 ? { color: '#ffffff', reverse: random(2) === 0 } : null;
  const style = (tool: number, draw: number) => ({
    layer, tool, draw, color, mask,
    alpha: 1 + random(255), texture: random(5) === 0 ? 1 + random(16) : 0,
    size: random(Math.min(40, maxSizeFor(baseTool(tool)!, draw)) + 1),
  });
  switch (random(12)) {
    case 0:
      return { type: 'shape', id, rect, ...style(pick([0, 2, 5, 6, 7, 8, 15, 17]), 4 + random(4)) };
    case 1:
      return { type: 'flood', id, layer, tool: pick([0, 2, 15]), color, alpha: 200, texture: 0, x, y };
    case 2:
      return { type: 'transform', id, layer, tool: 12 + random(3), rect };
    case 3:
      return { type: 'copy', id, layer, target: pick(layers), rect, x: x + random(100) - 50, y: y + random(100) - 50 };
    case 4:
      return { type: 'merge', id, layer, rect };
    case 5:
      return { type: 'alpha', id, layer, alpha: random(256) };
    default: {
      const points = [x, y];
      for (let i = 0; i < 3 + random(6); i++) points.push(points.at(-2)! + random(121) - 60, points.at(-1)! + random(121) - 60);
      return { type: 'stroke', id, points, ...style(pick([0, 1, 2, 3, 4, 5, 6, 7, 8, 15, 16]), random(3)) };
    }
  }
}
