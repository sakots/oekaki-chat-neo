import { MAX_LAYER_ALPHA } from '../neo/blend.ts';
import type { BlendMode } from '../neo/blend.ts';
import {
  TRANSPARENT_PIXEL, blendOver, cutPixels, emptyRect, forEachEllipseSpan, forEachRectangleSpan, unlockedSpans,
} from '../neo/brush.ts';
import type { Rect, SpanVisitor } from '../neo/brush.ts';
import { eraseSpans } from '../neo/eraser.ts';
import { findFloodRegion } from '../neo/flood-fill.ts';
import { mergeRectangle, mergeVisibleLayers } from '../neo/merge.ts';
import type { MergeLayer } from '../neo/merge.ts';
import { pencilBlend } from '../neo/pencil.ts';
import { SHAPE_EFFECT_TOOLS, applyShapeEffect } from '../neo/shape-effects.ts';
import { beginStroke, lockedPixels } from '../neo/stroke.ts';
import { rgb } from '../neo/surface.ts';
import { createTextureStencil } from '../neo/texture.ts';
import { FLIP_VERTICAL, OVAL, OVAL_OUTLINE, RECT_OUTLINE, ROTATE } from '../neo/tools.ts';
import { CANVAS_HEIGHT, CANVAS_WIDTH, ERASE_TOOLS } from './op.ts';
import type { LineStyle, PictureOp } from './op.ts';

const INITIAL_LAYERS = 2;
const FULL: Rect = { left: 0, top: 0, right: CANVAS_WIDTH, bottom: CANVAS_HEIGHT };
const UNUSED = new Uint8ClampedArray();

export interface LayerInfo {
  readonly id: string;
  readonly name: string;
  /** 0〜255。0は非表示 */
  readonly alpha: number;
  readonly mode: BlendMode;
}

/** レイヤーの構成。変えるときは丸ごと置き換える */
export interface LayerState {
  /** 下のレイヤーが先頭 */
  readonly layers: readonly LayerInfo[];
  /** これまでに作った数。次に足すレイヤーの名前に使う */
  readonly created: number;
}

function addLayer({ layers, created }: LayerState, id: string): LayerState {
  return { layers: [...layers, { id, name: `レイヤー${created}`, alpha: MAX_LAYER_ALPHA, mode: 'normal' }], created: created + 1 };
}

const stencil = createTextureStencil(CANVAS_WIDTH, CANVAS_HEIGHT);

/** 線を引き始める準備をする */
export function beginLine(style: LineStyle, data: Uint8ClampedArray) {
  return beginStroke(style, data, CANVAS_WIDTH, stencil(style.texture));
}

/** 部屋の絵。サーバーと全員が、同じ操作を同じ順序で適用して同じ画素にする */
export class Picture {
  state: LayerState;
  readonly #pixels = new Map<string, Uint8ClampedArray>();

  constructor(state?: LayerState, pixels: Iterable<[string, Uint8ClampedArray]> = []) {
    this.state = state ?? Array.from({ length: INITIAL_LAYERS }, (_, i) => String(i)).reduce(addLayer, { layers: [], created: 0 });
    for (const [layer, data] of pixels) this.#pixels.set(layer, data);
  }

  has(layer: string): boolean {
    return this.state.layers.some(({ id }) => id === layer);
  }

  /** レイヤーの画素。まだ何も描いていなければ undefined */
  existing(layer: string): Uint8ClampedArray | undefined {
    return this.#pixels.get(layer);
  }

  /** レイヤーの画素。まだ無ければ透明で作る */
  pixelsOf(layer: string): Uint8ClampedArray {
    let data = this.#pixels.get(layer);
    if (!data) {
      const words = new Uint32Array(CANVAS_WIDTH * CANVAS_HEIGHT).fill(TRANSPARENT_PIXEL);
      data = new Uint8ClampedArray(words.buffer);
      this.#pixels.set(layer, data);
    }
    return data;
  }

  /** 消したレイヤーの画素を捨てる */
  forget(layer: string): void {
    this.#pixels.delete(layer);
  }

  /** 操作を適用する。対象のレイヤーが先に削除されていれば何もしない */
  apply(op: PictureOp): void {
    if (op.type === 'add') {
      this.state = addLayer(this.state, op.id);
      return;
    }
    if (op.type === 'clear') {
      for (const { id } of this.state.layers) this.#words(this.existing(id))?.fill(TRANSPARENT_PIXEL);
      return;
    }
    if (!this.has(op.layer) || ('target' in op && !this.has(op.target))) return;
    switch (op.type) {
      case 'stroke': {
        const { brush } = beginLine(op, this.pixelsOf(op.layer));
        const { points } = op;
        const area = emptyRect();
        brush.down(points[0]!, points[1]!, area);
        for (let i = 2; i < points.length; i += 2) brush.move(points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!, area);
        brush.up(area);
        break;
      }
      case 'shape':
        this.#shape(op);
        break;
      case 'flood':
      case 'replace':
        this.#flood(op);
        break;
      case 'text':
        this.#text(op);
        break;
      case 'transform':
        if (op.tool === ROTATE) this.#rotate(op.layer, op.rect);
        else this.#flip(op.layer, op.rect, op.tool === FLIP_VERTICAL);
        break;
      case 'copy':
        this.#copy(op);
        break;
      case 'merge': {
        const visible = this.state.layers.filter(({ alpha }) => alpha > 0);
        if (visible.length >= 2 && visible.some(({ id }) => id === op.layer)) this.#merge(op.rect, visible, op.layer);
        break;
      }
      case 'mergeLayers':
        this.#merge(FULL, this.state.layers.filter(({ id }) => id === op.layer || id === op.target), op.target);
        break;
      case 'mergeVisible':
        this.#mergeVisible(op.layer);
        break;
      case 'alpha':
        this.#update(op.layer, { alpha: op.alpha });
        break;
      case 'property':
        this.#update(op.layer, { name: op.name, mode: op.mode });
        break;
      case 'move': {
        const layers = [...this.state.layers];
        const to = layers.findIndex(({ id }) => id === op.target);
        const [moved] = layers.splice(layers.findIndex(({ id }) => id === op.layer), 1);
        layers.splice(to, 0, moved!);
        this.state = { ...this.state, layers };
        break;
      }
      case 'remove':
        if (this.state.layers.length > 1) {
          this.state = { ...this.state, layers: this.state.layers.filter(({ id }) => id !== op.layer) };
        }
        break;
    }
  }

  #words(data: Uint8ClampedArray): Uint32Array;
  #words(data: Uint8ClampedArray | undefined): Uint32Array | undefined;
  #words(data: Uint8ClampedArray | undefined): Uint32Array | undefined {
    return data && new Uint32Array(data.buffer);
  }

  #update(layer: string, change: Partial<LayerInfo>): void {
    this.state = { ...this.state, layers: this.state.layers.map((info) => (info.id === layer ? { ...info, ...change } : info)) };
  }

  #shape({ layer, tool, draw, color, alpha, size, mask, texture, rect }: Extract<PictureOp, { type: 'shape' }>): void {
    if (alpha === 0) return;
    const data = this.pixelsOf(layer);
    // 楕円は範囲に収まる楕円（線楕円はサイズ分内側までの輪郭）、線四角は外周から内側へサイズ+1ドットの枠
    const shape: SpanVisitor = draw === OVAL || draw === OVAL_OUTLINE
      ? (visit) => forEachEllipseSpan(rect, CANVAS_WIDTH, visit, draw === OVAL_OUTLINE ? size : undefined)
      : (visit) => forEachRectangleSpan(rect, CANVAS_WIDTH, draw === RECT_OUTLINE ? size + 1 : 0, visit);
    const locked = lockedPixels(data, mask, stencil(texture));
    const spans = locked ? unlockedSpans(shape, locked) : shape;
    if (SHAPE_EFFECT_TOOLS.has(tool)) {
      applyShapeEffect(tool, data, CANVAS_WIDTH, CANVAS_HEIGHT, alpha, spans);
    } else if (ERASE_TOOLS.has(tool)) {
      eraseSpans(data, alpha, spans, () => {});
    } else {
      const paint = rgb(color);
      spans((start, end) => {
        for (let position = start; position < end; position++) pencilBlend(data, data, position * 4, paint, alpha);
      });
    }
  }

  #flood(op: Extract<PictureOp, { type: 'flood' | 'replace' }>): void {
    const data = this.pixelsOf(op.layer);
    const region = findFloodRegion(this.#words(data), CANVAS_WIDTH, CANVAS_HEIGHT, op.x, op.y).spans;
    const area: SpanVisitor = (visit) => {
      for (let i = 0; i < region.length; i += 2) visit(region[i]!, region[i + 1]!);
    };
    const locked = stencil(op.texture);
    const spans = locked ? unlockedSpans(area, locked) : area;
    if (op.type === 'flood' && ERASE_TOOLS.has(op.tool)) {
      eraseSpans(data, op.alpha, spans, () => {});
      return;
    }
    if (op.type === 'flood' && op.alpha === 0) return;
    const color = rgb(op.color);
    spans((start, end) => {
      for (let position = start; position < end; position++) {
        if (op.type === 'flood') pencilBlend(data, data, position * 4, color, op.alpha);
        else data.set([...color, op.alpha], position * 4);
      }
    });
  }

  #text({ layer, color, alpha, mask, texture, rect, runs }: Extract<PictureOp, { type: 'text' }>): void {
    if (alpha === 0) return;
    const data = this.pixelsOf(layer);
    const locked = lockedPixels(data, mask, stencil(texture));
    const paint = rgb(color);
    const width = rect.right - rect.left;
    let offset = 0;
    runs.forEach((length, index) => {
      if (index % 2 === 1) {
        for (let i = offset; i < offset + length; i++) {
          const position = (rect.top + Math.floor(i / width)) * CANVAS_WIDTH + rect.left + (i % width);
          if (!locked?.[position]) blendOver(data, position * 4, paint, alpha / 255);
        }
      }
      offset += length;
    });
  }

  #flip(layer: string, rect: Rect, vertical: boolean): void {
    const pixels = this.#words(this.pixelsOf(layer));
    const bottom = vertical ? Math.floor((rect.top + rect.bottom) / 2) : rect.bottom;
    const right = vertical ? rect.right : Math.floor((rect.left + rect.right) / 2);
    for (let y = rect.top; y < bottom; y++) {
      for (let x = rect.left; x < right; x++) {
        const a = y * CANVAS_WIDTH + x;
        const b = vertical
          ? (rect.top + rect.bottom - 1 - y) * CANVAS_WIDTH + x
          : y * CANVAS_WIDTH + rect.left + rect.right - 1 - x;
        const value = pixels[a]!;
        pixels[a] = pixels[b]!;
        pixels[b] = value;
      }
    }
  }

  /** 枠の左上を基準に、時計回りに90度回転する */
  #rotate(layer: string, rect: Rect): void {
    const { left, top, right, bottom } = rect;
    const w = right - left;
    const h = bottom - top;
    const data = this.pixelsOf(layer);
    const pixels = this.#words(data);
    const source = new Uint32Array(cutPixels(data, CANVAS_WIDTH, rect).buffer);
    for (let y = top; y < bottom; y++) pixels.fill(TRANSPARENT_PIXEL, y * CANVAS_WIDTH + left, y * CANVAS_WIDTH + right);
    for (let y = 0; y < Math.min(w, CANVAS_HEIGHT - top); y++) {
      for (let x = 0; x < Math.min(h, CANVAS_WIDTH - left); x++) {
        pixels[(top + y) * CANVAS_WIDTH + left + x] = source[(h - 1 - x) * w + y]!;
      }
    }
  }

  #copy({ layer, target, rect, x, y }: Extract<PictureOp, { type: 'copy' }>): void {
    const w = rect.right - rect.left;
    const image = cutPixels(this.pixelsOf(layer), CANVAS_WIDTH, rect);
    const data = this.pixelsOf(target);
    const left = Math.max(0, x);
    const right = Math.min(CANVAS_WIDTH, x + w);
    if (left >= right) return;
    for (let py = Math.max(0, y); py < Math.min(CANVAS_HEIGHT, y + rect.bottom - rect.top); py++) {
      const source = ((py - y) * w + left - x) * 4;
      data.set(image.subarray(source, source + (right - left) * 4), (py * CANVAS_WIDTH + left) * 4);
    }
  }

  #merge(rect: Rect, layers: readonly LayerInfo[], destination: string): void {
    const sources = layers.map((layer): MergeLayer => ({ data: this.pixelsOf(layer.id), alpha: layer.alpha, mode: layer.mode }));
    const index = layers.findIndex(({ id }) => id === destination);
    mergeRectangle(rect, CANVAS_WIDTH, sources, sources[index]!, () => UNUSED);
  }

  #mergeVisible(destination: string): void {
    const visible = this.state.layers.filter(({ alpha }) => alpha > 0);
    const merged = mergeVisibleLayers(
      visible.map(({ id, alpha, mode }) => ({ data: this.pixelsOf(id), alpha, mode })),
      CANVAS_WIDTH * CANVAS_HEIGHT,
    );
    for (const { id } of visible) this.#words(this.pixelsOf(id)).fill(TRANSPARENT_PIXEL);
    this.pixelsOf(destination).set(merged);
    this.state = {
      ...this.state,
      layers: this.state.layers.map((layer) => ({
        ...layer,
        alpha: layer.alpha > 0 ? MAX_LAYER_ALPHA : 0,
        mode: layer.id === destination ? 'normal' : layer.mode,
      })),
    };
  }
}
