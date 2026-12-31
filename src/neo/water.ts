import type { Brush, StrokeTarget } from "./brush.ts";
import { createSoftBrush } from "./soft-brush.ts";

/**
 * Java 版の水彩。打つたびに筆の範囲の平均の色（不透明度を含む）を拾って現在の色へ寄せ、
 * 範囲の画素を重みに応じてその色へ近づける。1 ドットごとに打つ。
 */
export function createWater(target: StrokeTarget): Brush {
  const { width, color, locked } = target;
  // 値は 0〜255 に収まるので、丸めと範囲の確認が速い型で読み書きする
  const data = new Uint8Array(target.data.buffer);
  const a = target.alpha / 255;
  // 拾った色を現在の色へ寄せる割合と、画素を近づける割合
  const mix = a / 3;
  const strength = Math.pow(a, 1.05);
  const [penR, penG, penB] = color as [number, number, number];

  // サイズが大きいと1回に数千画素を読み書きするので、配列や関数を使わずに計算する
  return createSoftBrush(target, 1, (x, y, kernel, x0, y0, x1, y1) => {
    const { weights } = kernel;
    const left = x + kernel.left;
    const top = y + kernel.top;
    // 筆の範囲の平均（r, g, b, a）
    let r = 0;
    let g = 0;
    let b = 0;
    let o = 0;
    let count = 0;
    for (let py = y0; py < y1; py++) {
      let weight = (py - top) * kernel.width + (x0 - left);
      let position = py * width + x0;
      for (let px = x0; px < x1; px++, weight++, position++) {
        // Java 版と同じく、マスクされた画素の色は拾わない
        if (weights[weight] === 0 || locked?.[position]) continue;
        const index = position * 4;
        r += data[index]!;
        g += data[index + 1]!;
        b += data[index + 2]!;
        o += data[index + 3]!;
        count++;
      }
    }
    if (count === 0) return;
    r = r / count + (penR - r / count) * mix;
    g = g / count + (penG - g / count) * mix;
    b = b / count + (penB - b / count) * mix;
    o = o / count + (255 - o / count) * mix;
    for (let py = y0; py < y1; py++) {
      let weight = (py - top) * kernel.width + (x0 - left);
      let index = (py * width + x0) * 4;
      for (let px = x0; px < x1; px++, weight++, index += 4) {
        const k = weights[weight]! * strength;
        if (k === 0) continue;
        const oldR = data[index]!;
        const oldG = data[index + 1]!;
        const oldB = data[index + 2]!;
        const oldO = data[index + 3]!;
        data[index] = (oldR + (r - oldR) * k + 0.5) | 0;
        data[index + 1] = (oldG + (g - oldG) * k + 0.5) | 0;
        data[index + 2] = (oldB + (b - oldB) * k + 0.5) | 0;
        data[index + 3] = (oldO + (o - oldO) * k + 0.5) | 0;
      }
    }
  });
}
