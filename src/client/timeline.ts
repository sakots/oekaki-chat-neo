import { TRANSPARENT_PIXEL, cutPixels, emptyRect } from '../neo/brush.ts';
import type { Brush, Rect } from '../neo/brush.ts';
import { TILE_COUNT, footprintOf, forEachStrokeTile, forEachTile, overlaps, tileRect } from '../shared/footprint.ts';
import type { Footprint } from '../shared/footprint.ts';
import { CANVAS_WIDTH } from '../shared/op.ts';
import type { LineStyle, PictureOp } from '../shared/op.ts';
import { Picture, beginLine } from '../shared/picture.ts';
import type { LayerState } from '../shared/picture.ts';
import { WINDOW } from '../shared/protocol.ts';
import type { HistoryEntry } from '../shared/protocol.ts';

/** 取り消しのために持つ画素の合計の上限（バイト） */
const MAX_JOURNAL_BYTES = 256 * 1024 * 1024;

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

/** 操作で変わった所の、変わる前の状態。取り消しの途中では、変わった後の状態と入れ替えて使う */
interface Journal {
  tiles: { layer: string; tile: number; pixels: Uint8ClampedArray }[];
  state: LayerState | undefined;
  bytes: number;
}

interface Entry {
  op: PictureOp;
  footprint: Footprint;
  active: boolean;
  /** 無効な操作と、画素の合計の上限を超えて捨てた操作では undefined */
  journal: Journal | undefined;
}

/** 画素が変わりうるレイヤー */
function writtenLayers(op: PictureOp, { layers }: LayerState): string[] {
  switch (op.type) {
    case 'clear':
    case 'merge':
    case 'mergeVisible':
    case 'mergeLayers':
      return layers.map(({ id }) => id);
    case 'copy':
      return [op.target];
    case 'alpha':
    case 'move':
    case 'add':
    case 'remove':
    case 'property':
      return [];
    default:
      return [op.layer];
  }
}

/** 1タイルを切り出す。`data` がなければ透明にする */
function cutTile(data: Uint8ClampedArray | undefined, tile: number): Uint8ClampedArray {
  const rect = tileRect(tile);
  if (data) return cutPixels(data, CANVAS_WIDTH, rect);
  const words = new Uint32Array((rect.right - rect.left) * (rect.bottom - rect.top)).fill(TRANSPARENT_PIXEL);
  return new Uint8ClampedArray(words.buffer);
}

function pasteTile(data: Uint8ClampedArray, pixels: Uint8ClampedArray, tile: number): void {
  const { left, top, right, bottom } = tileRect(tile);
  const rowLength = (right - left) * 4;
  for (let y = top; y < bottom; y++) {
    data.set(pixels.subarray((y - top) * rowLength, (y - top + 1) * rowLength), (y * CANVAS_WIDTH + left) * 4);
  }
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

function isSameState(a: LayerState, b: LayerState): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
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
  /** 直近の操作。サーバーと同じ数だけ持つ */
  #entries: Entry[] = [];
  #journalBytes = 0;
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
  load(picture: Picture, entries: readonly HistoryEntry[]): void {
    this.#picture = picture;
    this.#views.clear();
    this.#lives.clear();
    this.#changes = [];
    this.#journalBytes = 0;
    this.#entries = entries.map(({ op, active }) => ({ op, active, footprint: footprintOf(op), journal: undefined }));
    for (const entry of this.#entries) if (entry.active) this.#run(entry);
    this.#trim();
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

  /** 確定した操作を、受け取った順に適用する。絵もレイヤーも変わらなければ false を返す */
  commit(op: PictureOp): boolean {
    const live = this.#lives.get(op.id);
    const footprint = footprintOf(op);
    const entry: Entry = { op, footprint, active: true, journal: undefined };
    this.#entries.push(entry);
    if (live && op.type === 'stroke' && !live.tainted && isSame(live.points, op.points)) {
      this.finish(op.id);
      const view = this.#views.get(op.layer)!;
      this.#run(entry, () => {
        const data = this.#picture.pixelsOf(op.layer);
        footprint.tiles.forEach((value, tile) => {
          if (value === 1) copyTile(data, view, tile);
        });
      });
    } else {
      this.#run(entry);
    }
    const changed = entry.journal!.tiles.length > 0 || entry.journal!.state !== undefined;
    this.#trim();
    this.#lives.delete(op.id);
    this.#settle(live ? [footprint, live.footprint] : [footprint]);
    return changed;
  }

  /**
   * 操作を取り消す・やり直す。対象まで新しい順に戻し、影響を受けた操作だけを計算し直しながら進める。
   * 戻すための画素が残っていなければ、何もせず false を返す。
   */
  setActive(id: string, active: boolean): boolean {
    const index = this.#entries.findIndex(({ op }) => op.id === id);
    const [target, ...later] = this.#entries.slice(index);
    if (index < 0 || !target) return false;
    if ([target, ...later].some((entry) => entry.active && !entry.journal)) return false;

    for (const entry of later.toReversed()) this.#swap(entry);
    this.#swap(target);
    this.#discard(target);
    target.active = active;
    if (active) this.#run(target);

    const changed = [target.footprint];
    for (const entry of later) {
      if (!entry.active) continue;
      if (changed.some((footprint) => overlaps(footprint, entry.footprint))) {
        this.#discard(entry);
        this.#run(entry);
        changed.push(entry.footprint);
      } else {
        this.#swap(entry);
      }
    }
    this.#trim();
    this.#settle(changed);
    return true;
  }

  /** 操作を適用し、変わる前の画素とレイヤーの構成を控える */
  #run(entry: Entry, apply = () => this.#picture.apply(entry.op)): void {
    const picture = this.#picture;
    const { state } = picture;
    const before: Journal['tiles'] = [];
    for (const layer of writtenLayers(entry.op, state)) {
      const data = picture.existing(layer);
      entry.footprint.tiles.forEach((value, tile) => {
        if (value === 1) before.push({ layer, tile, pixels: cutTile(data, tile) });
      });
    }
    apply();
    const tiles = before.filter(({ layer, tile, pixels }) => {
      const data = picture.existing(layer);
      if (!data) return false;
      const words = new Uint32Array(pixels.buffer);
      return new Uint32Array(cutTile(data, tile).buffer).some((word, i) => word !== words[i]);
    });
    const bytes = tiles.reduce((sum, { pixels }) => sum + pixels.length, 0);
    entry.journal = { tiles, bytes, state: isSameState(state, picture.state) ? undefined : state };
    this.#journalBytes += bytes;
  }

  /** 控えと今の絵を入れ替える */
  #swap({ journal }: Entry): void {
    if (!journal) return;
    const picture = this.#picture;
    for (const item of journal.tiles) {
      const data = picture.pixelsOf(item.layer);
      const current = cutTile(data, item.tile);
      pasteTile(data, item.pixels, item.tile);
      item.pixels = current;
    }
    if (journal.state) [journal.state, picture.state] = [picture.state, journal.state];
  }

  #discard(entry: Entry): void {
    this.#journalBytes -= entry.journal?.bytes ?? 0;
    entry.journal = undefined;
  }

  /** 取り消せる範囲と、画素の合計の上限を超えた分を捨てる */
  #trim(): void {
    while (this.#entries.length > WINDOW) {
      const entry = this.#entries.shift()!;
      this.#discard(entry);
      if (entry.op.type === 'remove' && !this.#picture.has(entry.op.layer)) this.#picture.forget(entry.op.layer);
    }
    for (const entry of this.#entries) {
      if (this.#journalBytes <= MAX_JOURNAL_BYTES) break;
      this.#discard(entry);
    }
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
