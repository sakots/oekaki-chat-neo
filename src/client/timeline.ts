import { TRANSPARENT_PIXEL, emptyRect } from '../neo/brush.ts';
import type { Brush, Rect } from '../neo/brush.ts';
import { TILE_COUNT, footprintOf, forEachStrokeTile, forEachTile, overlaps, tileRect } from '../shared/footprint.ts';
import type { Footprint } from '../shared/footprint.ts';
import { CANVAS_WIDTH } from '../shared/op.ts';
import type { LineStyle, Op } from '../shared/op.ts';
import { Picture, beginLine } from '../shared/picture.ts';
import type { LayerState } from '../shared/picture.ts';

/** 描いている途中か、確定を待っている線 */
interface Live {
  style: LineStyle;
  points: number[];
  brush: Brush;
  footprint: Footprint;
  startedAt: number;
  /** 他の操作と重なり、確定した絵の上で描いた結果と違いうるか */
  tainted: boolean;
  finished: boolean;
}

/** `from` の1タイルを `to` へ写す。`from` がなければ透明にする */
function copyTile(to: Uint8ClampedArray, from: Uint8ClampedArray | undefined, tile: number): void {
  const { left, top, right, bottom } = tileRect(tile);
  for (let y = top; y < bottom; y++) {
    const start = y * CANVAS_WIDTH + left;
    const end = y * CANVAS_WIDTH + right;
    if (from) to.set(from.subarray(start * 4, end * 4), start * 4);
    else new Uint32Array(to.buffer).fill(TRANSPARENT_PIXEL, start, end);
  }
}

function isSame(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/**
 * 確定した絵と、その上に途中の線を重ねた表示用の絵を持つ。
 * 途中の線は表示用の写しに描き、確定したときに他の操作と重なっていなければ、その結果をそのまま使う。
 */
export class Timeline {
  /** 表示し直すタイルに1を入れる。表示した側が0に戻す */
  readonly dirty = new Uint8Array(TILE_COUNT);
  readonly #onChange: () => void;
  #picture = new Picture();
  /** 途中の線があるレイヤーの、表示用の写し */
  readonly #views = new Map<string, Uint8ClampedArray>();
  readonly #lives = new Map<string, Live>();
  /** 途中の線がある間に変わった範囲 */
  #changes: { footprint: Footprint; at: number }[] = [];
  #clock = 0;

  constructor(onChange: () => void) {
    this.#onChange = onChange;
  }

  get state(): LayerState {
    return this.#picture.state;
  }

  /** 表示するレイヤーの画素。まだ何も描いていなければ undefined */
  pixels(layer: string): Uint8ClampedArray | undefined {
    return this.#views.get(layer) ?? this.#picture.existing(layer);
  }

  /** サーバーから受け取った絵で置き換える。途中の線は捨てる */
  load(picture: Picture, ops: readonly Op[]): void {
    this.#picture = picture;
    this.#views.clear();
    this.#lives.clear();
    this.#changes = [];
    for (const op of ops) picture.apply(op);
    this.dirty.fill(1);
    this.#onChange();
  }

  /** 線を引き始める。点は `extend` で渡す */
  begin(id: string, style: LineStyle): void {
    if (!this.#picture.has(style.layer)) return;
    let view = this.#views.get(style.layer);
    if (!view) {
      view = this.#picture.pixelsOf(style.layer).slice();
      this.#views.set(style.layer, view);
    }
    this.#lives.set(id, {
      style,
      points: [],
      brush: beginLine(style, view).brush,
      footprint: { layer: style.layer, tiles: new Uint8Array(TILE_COUNT), state: false },
      startedAt: ++this.#clock,
      tainted: false,
      finished: false,
    });
  }

  extend(id: string, added: readonly number[]): void {
    const live = this.#lives.get(id);
    if (!live) return;
    const { points, brush, style } = live;
    this.#paint((area) => {
      for (let i = 0; i < added.length; i += 2) {
        points.push(added[i]!, added[i + 1]!);
        const index = points.length / 2 - 1;
        forEachStrokeTile(style.draw, points, index, (tile) => this.#occupy(live, tile));
        if (index === 0) brush.down(points[0]!, points[1]!, area);
        else brush.move(points[index * 2 - 2]!, points[index * 2 - 1]!, points[index * 2]!, points[index * 2 + 1]!, area);
      }
    });
  }

  /** 線を引き終える。確定するまでは表示に残す */
  finish(id: string): void {
    const live = this.#lives.get(id);
    if (!live || live.finished) return;
    live.finished = true;
    this.#paint((area) => live.brush.up(area));
  }

  /** 確定しなかった線を消す */
  cancel(id: string): void {
    const live = this.#lives.get(id);
    if (!live) return;
    this.#lives.delete(id);
    this.#settle([live.footprint]);
  }

  /** 確定した操作を、受け取った順に適用する */
  commit(op: Op): void {
    const live = this.#lives.get(op.id);
    const footprint = footprintOf(op);
    if (live && op.type === 'stroke' && !live.tainted && isSame(live.points, op.points)) {
      this.finish(op.id);
      const view = this.#views.get(op.layer)!;
      const data = this.#picture.pixelsOf(op.layer);
      footprint.tiles.forEach((value, tile) => {
        if (value === 1) copyTile(data, view, tile);
      });
    } else {
      this.#picture.apply(op);
    }
    this.#lives.delete(op.id);
    this.#settle(live ? [footprint, live.footprint] : [footprint]);
  }

  #paint(paint: (area: Rect) => void): void {
    const area = emptyRect();
    paint(area);
    forEachTile(area, (tile) => {
      this.dirty[tile] = 1;
    });
    this.#onChange();
  }

  /** 線の範囲にタイルを加え、引き始めてからの他の操作と重なるか調べる */
  #occupy(live: Live, tile: number): void {
    const { footprint, style, startedAt } = live;
    if (footprint.tiles[tile] === 1) return;
    footprint.tiles[tile] = 1;
    for (const other of this.#lives.values()) {
      if (other !== live && other.style.layer === style.layer && other.footprint.tiles[tile] === 1) {
        other.tainted = live.tainted = true;
      }
    }
    live.tainted ||= this.#changes.some(
      ({ footprint: { layer, tiles }, at }) => at > startedAt && tiles[tile] === 1 && (layer === null || layer === style.layer),
    );
  }

  /** 確定した絵が変わったことを、残っている途中の線と表示に反映する */
  #settle(footprints: readonly Footprint[]): void {
    for (const [layer, view] of this.#views) {
      const lives = [...this.#lives.values()].filter(({ style }) => style.layer === layer);
      if (lives.length === 0) {
        this.#views.delete(layer);
        continue;
      }
      for (const footprint of footprints) {
        if (footprint.layer !== null && footprint.layer !== layer) continue;
        footprint.tiles.forEach((value, tile) => {
          // 途中の線が通ったタイルは、その線が確定したときに写す
          if (value === 1 && !lives.some((live) => live.footprint.tiles[tile] === 1)) {
            copyTile(view, this.#picture.existing(layer), tile);
          }
        });
      }
    }
    for (const footprint of footprints) {
      for (const live of this.#lives.values()) live.tainted ||= overlaps(live.footprint, footprint);
      if (this.#lives.size > 0) this.#changes.push({ footprint, at: ++this.#clock });
      if (footprint.state) this.dirty.fill(1);
      else footprint.tiles.forEach((value, tile) => {
        if (value === 1) this.dirty[tile] = 1;
      });
    }
    if (this.#lives.size === 0) this.#changes = [];
    this.#onChange();
  }
}
