import type { BlendMode } from "./blend.ts";
import type { Rect } from "./brush.ts";

export const rgb = (hex: string) => [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));

/**
 * 今の色 `c` に、合成方法 `mode` で画素の色 `p` を重み `k`（画素とレイヤーの不透明度の積）だけ重ねたときの変化量。
 * 目標の色はノーマルで p、乗算で c × p ÷ 255（丸めない）、反転で 255 − p。整数のまま 255 倍して計算する。
 */
const blendStep = (mode: BlendMode, c: number, p: number, k: number) => {
  const diff = mode === "multiply" ? c * (p - 255) : ((mode === "reverse" ? 255 - p : p) - c) * 255;
  return Math.trunc((diff * k) / 16581375);
};

/** 重ねるレイヤー。まだ何も描いていなければ `data` を省く。 */
export interface SurfaceLayer {
  alpha: number;
  mode: BlendMode;
  data: Uint8ClampedArray | undefined;
}

export interface Surface {
  /** 表示中の絵（RGBA） */
  readonly display: ImageData;
  /** `rect` の範囲を、背景色の上に `layers` を下から重ねて表示し直す */
  show(rect: Rect, layers: readonly SurfaceLayer[]): void;
}

/** レイヤーを下から重ねて `canvas` に表示する。 */
export function createSurface(canvas: HTMLCanvasElement, background: string): Surface {
  const { width, height } = canvas;
  const ctx = canvas.getContext("2d");
  const display = new ImageData(width, height);
  const bg = rgb(background);
  const show = (rect: Rect, layers: readonly SurfaceLayer[]) => {
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    const right = Math.min(width, rect.right);
    const bottom = Math.min(height, rect.bottom);
    if (left >= right || top >= bottom) return;
    const out = display.data;
    const visible = layers.filter((layer) => layer.alpha > 0);
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const index = (y * width + x) * 4;
        let r = bg[0]!;
        let g = bg[1]!;
        let b = bg[2]!;
        for (const layer of visible) {
          const { data } = layer;
          if (!data) continue;
          const a = data[index + 3]!;
          if (a === 0) continue;
          // Java 版と同じく、(目標の色 − 今の色) × 画素の不透明度 × レイヤーの不透明度 ÷ 65025 を 0 に近い側へ切り捨てる
          const k = a * layer.alpha;
          r += blendStep(layer.mode, r, data[index]!, k);
          g += blendStep(layer.mode, g, data[index + 1]!, k);
          b += blendStep(layer.mode, b, data[index + 2]!, k);
        }
        out[index] = r;
        out[index + 1] = g;
        out[index + 2] = b;
        out[index + 3] = 255;
      }
    }
    ctx?.putImageData(display, 0, 0, left, top, right - left, bottom - top);
  };
  return { display, show };
}
