import { WATER } from '../neo/tools.ts';
import { stepsBetween } from '../shared/op.ts';
import type { Op } from '../shared/op.ts';

/** 操作の計算にかかる時間の、多めの見積もり（ミリ秒）。遅い条件で測った値から決めた */
export function costOf(op: Op): number {
  switch (op.type) {
    case 'stroke': {
      const { points, tool, size } = op;
      let length = 1;
      for (let i = 2; i < points.length; i += 2) {
        length += stepsBetween(points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!);
      }
      const area = (size + 1) ** 2;
      const perDot = tool === WATER ? 0.005 + area * 0.0003 : Math.min(0.04, 0.005 + area * 0.0001);
      // マスクがあると、引き始めにレイヤー全体を調べる
      return (op.mask ? 20 : 5) + length * perDot;
    }
    case 'shape':
    case 'text':
      return 20 + ((op.rect.right - op.rect.left) * (op.rect.bottom - op.rect.top)) / 5000;
    case 'flood':
    case 'replace':
    case 'mergeLayers':
      return 100;
    case 'merge':
    case 'mergeVisible':
      return 200;
    default:
      return 10;
  }
}
