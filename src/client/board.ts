import { MAX_LAYER_ALPHA } from '../neo/blend.ts';
import { createRightButton } from '../neo/right-button.ts';
import { createSurface } from '../neo/surface.ts';
import { deliverTaps } from '../neo/tap.ts';
import { createToolbar } from '../neo/toolbar.ts';
import { createTopbar } from '../neo/topbar.ts';
import { createView } from '../neo/view.ts';
import { keepInside } from '../neo/window.ts';
import { TILE_COLUMNS, TILE_COUNT, tileRect } from '../shared/footprint.ts';
import { CANVAS_HEIGHT, CANVAS_WIDTH, MAX_LAYER_NAME_LENGTH, isUndoable } from '../shared/op.ts';
import type { LineStyle, Op } from '../shared/op.ts';
import { Picture } from '../shared/picture.ts';
import type { LayerInfo } from '../shared/picture.ts';
import { MAX_LIVE_POINTS, WINDOW } from '../shared/protocol.ts';
import type { BakedPicture, ClientMessage, LiveMessage, ServerMessage } from '../shared/protocol.ts';
import { element } from './dom.ts';
import { History } from './history.ts';
import { OpLog } from './op-log.ts';
import { setUpPainter } from './painter.ts';
import { Timeline } from './timeline.ts';

const LIVE_INTERVAL = 40;
const PAPER = '#ffffff';

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

/** ツールから絵を変えるための窓口 */
export interface Board {
  readonly online: boolean;
  /** 表示している絵（RGBA） */
  readonly display: Uint8ClampedArray;
  /** レイヤーの画素。まだ何も描いていなければ undefined */
  pixels(layer: string): Uint8ClampedArray | undefined;
  submit(op: WithoutId<Op>): void;
  /** 線を引き始め、IDを返す。点は `extendStroke` で渡す */
  beginStroke(style: LineStyle): string;
  extendStroke(id: string, points: readonly number[]): void;
  finishStroke(id: string, style: LineStyle, points: number[]): void;
}

export function setUpBoard(send: (message: ClientMessage) => void, nextId: () => string) {
  const canvas = element<HTMLCanvasElement>('neo-canvas');
  const container = element('neo-container');
  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;

  const log = new OpLog();
  const history = new History();
  /** このページで最初の入室を済ませたか */
  let visited = false;
  let online = false;
  let frame = 0;
  const requestRender = () => {
    frame ||= requestAnimationFrame(render);
  };
  const timeline = new Timeline(requestRender);
  const surface = createSurface(canvas, PAPER);
  /** 不透明度のバーを動かしてから、確定するまでの自分の表示 */
  let previewed: { layer: string; alpha: number; id?: string } | undefined;
  let shownLayers: readonly LayerInfo[] = [];
  /** まだ送っていない、描いている線の続き */
  let live: LiveMessage | undefined;
  let liveTimer = 0;

  function layers(): readonly LayerInfo[] {
    const { layers } = timeline.state;
    const preview = previewed;
    return preview ? layers.map((layer) => (layer.id === preview.layer ? { ...layer, alpha: preview.alpha } : layer)) : layers;
  }

  function render(): void {
    frame = 0;
    const shown = layers().map(({ id, alpha, mode }) => ({ alpha, mode, data: timeline.pixels(id) }));
    const { dirty } = timeline;
    for (let tile = 0; tile < TILE_COUNT; tile++) {
      if (dirty[tile] === 0) continue;
      // 横に並んだタイルはまとめて描く
      const first = tile;
      while ((tile + 1) % TILE_COLUMNS !== 0 && dirty[tile + 1] === 1) tile++;
      surface.show({ ...tileRect(first), right: tileRect(tile).right }, shown);
    }
    dirty.fill(0);
  }

  function updateLayers(): void {
    shownLayers = timeline.state.layers;
    toolbar.layers.update(layers());
    timeline.dirty.fill(1);
    requestRender();
  }

  function submit(op: WithoutId<Op>, id = nextId()): string | undefined {
    if (!online) return undefined;
    enqueue({ ...op, id } as Op);
    return id;
  }

  /** 確定するまで持ち、切断しても送り直す */
  function enqueue(op: Op): void {
    log.add(op);
    send({ type: 'op', op });
    if (isUndoable(op)) history.push(op.id);
    // ShiPainterNEOと同じく、レイヤーを増減したら前の操作には戻れない
    else if (op.type === 'add' || op.type === 'remove') history.clear();
  }

  function step(type: 'undo' | 'redo'): void {
    if (!online) return;
    const target = history[type]();
    if (target !== undefined) submit({ type, target });
  }

  function forgetOp(id: string): void {
    history.retain((other) => other !== id);
  }

  function flushLive(): void {
    clearTimeout(liveTimer);
    liveTimer = 0;
    if (!live || live.points.length === 0) return;
    send(live);
    live = { type: 'live', id: live.id, points: [] };
  }

  const board: Board = {
    get online() {
      return online;
    },
    display: surface.display.data,
    pixels: (layer) => timeline.pixels(layer),
    submit,
    beginStroke(style) {
      const id = nextId();
      timeline.begin(id, style);
      live = { type: 'live', id, style, points: [] };
      return id;
    },
    extendStroke(id, points) {
      timeline.extend(id, points);
      live!.points.push(...points);
      if (live!.points.length >= MAX_LIVE_POINTS * 2) flushLive();
      else liveTimer ||= window.setTimeout(flushLive, LIVE_INTERVAL);
    },
    finishStroke(id, style, points) {
      flushLive();
      live = undefined;
      timeline.finish(id);
      enqueue({ type: 'stroke', id, ...style, points });
    },
  };

  const layoutView = createView(container, canvas, {});
  createTopbar(container, {
    undo: () => step('undo'),
    redo: () => step('redo'),
    fill: () => toolbar.startFill(),
  }, element('share'));
  const toolbar = createToolbar(container, {}, {
    previewAlpha({ id }, alpha) {
      if (!online) return;
      previewed = { layer: id, alpha };
      updateLayers();
    },
    setAlpha({ id }, alpha) {
      const sent = submit({ type: 'alpha', layer: id, alpha });
      previewed = sent === undefined ? undefined : { layer: id, alpha, id: sent };
      updateLayers();
    },
    move: (source, target) => submit({ type: 'move', layer: source.id, target: target.id }),
    merge: (source, target) => submit({ type: 'mergeLayers', layer: source.id, target: target.id }),
    mergeVisible: ({ id }) => submit({ type: 'mergeVisible', layer: id }),
    add: () => submit({ type: 'add' }),
    remove: ({ id }) => submit({ type: 'remove', layer: id }),
    setProperty: ({ id }, name, mode) => submit({ type: 'property', layer: id, name: name.slice(0, MAX_LAYER_NAME_LENGTH), mode }),
    drawPreview: ({ id }, target) => drawPreview(timeline.pixels(id), target),
  });
  toolbar.layers.update(layers());
  const placeRightButton = createRightButton(container, {});
  deliverTaps(container);
  const finishStroke = setUpPainter(canvas, container, toolbar, board);
  new ResizeObserver(() => {
    layoutView(toolbar.layout());
    container.querySelectorAll<HTMLElement>('.neo-window').forEach(keepInside);
    placeRightButton();
  }).observe(container);

  /** 操作の結果が決まったら、不透明度の仮の表示をやめる */
  function settlePreview(id: string): void {
    if (previewed?.id !== id) return;
    previewed = undefined;
    updateLayers();
  }

  return {
    /** `picture` に直近の操作を重ねたサーバーの絵に置き換え、届いていなかった自分の操作を送り直す */
    restore(picture: Picture, { seq, entries }: Extract<ServerMessage, { type: 'welcome' }>): void {
      log.reset(seq, entries.map(({ op }) => op));
      previewed = undefined;
      timeline.load(picture, entries);
      if (visited) {
        const known = new Set([...entries.map(({ op }) => op.id), ...log.pending.map(({ id }) => id)]);
        history.retain((id) => known.has(id));
      } else {
        for (const { op, active, mine } of entries.slice(-WINDOW)) if (mine && active && isUndoable(op)) history.push(op.id);
        visited = true;
      }
      updateLayers();
      for (const op of log.pending) {
        if (op.type === 'stroke') {
          const { type: _type, id, points, ...style } = op;
          timeline.begin(id, style);
          timeline.extend(id, points);
          timeline.finish(id);
        }
        send({ type: 'op', op });
      }
      online = true;
      canvas.classList.remove('offline');
    },
    /** 確定した操作を適用する。連番が続いていないか、取り消しに要る画素がなければ false を返す */
    confirm(seq: number, op: Op): boolean {
      if (!log.confirm(seq, op.id)) return false;
      if (op.type === 'undo' || op.type === 'redo') {
        if (!timeline.setActive(op.target, op.type === 'redo')) return false;
      } else if (!timeline.commit(op)) {
        forgetOp(op.id);
      }
      settlePreview(op.id);
      if (timeline.state.layers !== shownLayers) updateLayers();
      return true;
    },
    reject(id: string): void {
      const op = log.pending.find((pending) => pending.id === id);
      if (!op) return;
      log.settle(id);
      forgetOp(op.type === 'undo' || op.type === 'redo' ? op.target : id);
      timeline.cancel(id);
      settlePreview(id);
    },
    /** 他の人が描いている途中の線 */
    showLive({ id, style, points }: LiveMessage): void {
      if (style) timeline.begin(id, style);
      timeline.extend(id, points);
    },
    cancelLive: (id: string) => timeline.cancel(id),
    /** 今見えている絵のPNG */
    toPng(): Promise<Blob> {
      // まだ画面に出していない変更も含める
      render();
      return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNGを作れません'))), 'image/png');
      });
    },
    disable(): void {
      finishStroke();
      online = false;
      canvas.classList.add('offline');
    },
  };
}

/** サーバーが焼き込んだ絵を展開する */
export async function unpackPicture(baked: BakedPicture | null): Promise<Picture> {
  if (!baked) return new Picture();
  const { state, layers, pixels } = baked;
  const compressed = Uint8Array.from(atob(pixels), (char) => char.charCodeAt(0));
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate'));
  const data = await new Response(stream).arrayBuffer();
  const size = CANVAS_WIDTH * CANVAS_HEIGHT * 4;
  // 画素を32ビットずつ扱う処理が隣のレイヤーに触れないよう、レイヤーごとに分ける
  return new Picture(state, layers.map((id, i) => [id, new Uint8ClampedArray(data.slice(i * size, (i + 1) * size))]));
}

/** 白地の上に、レイヤーの各点に近い画素を重ねる */
function drawPreview(data: Uint8ClampedArray | undefined, target: HTMLCanvasElement): void {
  const image = new ImageData(target.width, target.height);
  image.data.fill(255);
  for (let y = 0; data && y < target.height; y++) {
    const sy = Math.floor(((y + 0.5) * CANVAS_HEIGHT) / target.height);
    for (let x = 0; x < target.width; x++) {
      const sx = Math.floor(((x + 0.5) * CANVAS_WIDTH) / target.width);
      const from = (sy * CANVAS_WIDTH + sx) * 4;
      const to = (y * target.width + x) * 4;
      const alpha = data[from + 3]!;
      for (let c = 0; c < 3; c++) image.data[to + c] = 255 + Math.trunc(((data[from + c]! - 255) * alpha) / MAX_LAYER_ALPHA);
    }
  }
  target.getContext('2d')!.putImageData(image, 0, 0);
}
