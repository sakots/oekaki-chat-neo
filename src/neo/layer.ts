import type { LayerInfo } from "../shared/picture.ts";
import { MAX_LAYER_ALPHA, type BlendMode } from "./blend.ts";
import { trackPointer } from "./drag.ts";
import { messages } from "./i18n.ts";
import { openLayerProperty } from "./layer-property.ts";
import { createWindow, keepInside } from "./window.ts";

/** 部屋で共有しているレイヤー。変わるたびに `update` で新しい値を受け取る。 */
type Layer = LayerInfo;

export interface Layers {
  /** ツールバーに置くレイヤーの行 */
  row: HTMLElement;
  current(): Layer;
  /** 部屋のレイヤー（下が先頭）が変わったら呼ぶ */
  update(next: readonly Layer[]): void;
}

/** 部屋のレイヤーへの操作。結果は `update` で返る。 */
export interface LayerActions {
  /** ドラッグしている間、自分の画面だけで不透明度を変える */
  previewAlpha(layer: Layer, alpha: number): void;
  setAlpha(layer: Layer, alpha: number): void;
  move(source: Layer, target: Layer): void;
  merge(source: Layer, target: Layer): void;
  mergeVisible(layer: Layer): void;
  add(): void;
  remove(layer: Layer): void;
  setProperty(layer: Layer, name: string, mode: BlendMode): void;
  /** `layer` の絵を縮小して `canvas` に描く */
  drawPreview(layer: Layer, canvas: HTMLCanvasElement): void;
}

/** プレビューの大きさ（ドット） */
const PREVIEW_SIZE = 56;

/**
 * 選択中のレイヤーを持ち、ツールバーに置くレイヤーの行を返す。
 * 行を初めてクリックしたら、`container` にレイヤーウインドウを置く。
 */
export function createLayers(config: Record<string, string>, container: HTMLElement, actions: LayerActions): Layers {
  // 下のレイヤーが先頭
  let layers: readonly Layer[] = [];
  let current = 0;
  let win: HTMLElement | null = null;
  let list: HTMLElement | null = null;
  let items: { item: HTMLElement; name: HTMLElement; bar: HTMLElement }[] = [];
  // 名前にポインタを乗せたときのプレビュー
  let usePreview = true;
  const preview = document.createElement("canvas");
  preview.className = "neo-layer-preview";
  preview.width = PREVIEW_SIZE;
  preview.height = PREVIEW_SIZE;
  preview.hidden = true;

  /** 一覧の行は作った後も使い続けるので、今の値を番号で探す */
  const latest = ({ id }: Layer) => layers.find((layer) => layer.id === id)!;
  const toggleVisible = (layer: Layer) => actions.setAlpha(layer, layer.alpha === 0 ? MAX_LAYER_ALPHA : 0);

  const row = document.createElement("div");
  row.id = "neo-layer";
  row.className = "neo-layer";
  row.style.backgroundColor = config["tool_color_bar"] ?? "#ddddff";
  row.style.color = config["tool_color_text"] ?? "#773333";
  row.style.borderColor = config["tool_color_frame"] ?? "#000000";
  const frameColor = config["window_color_frame"] ?? "#000000";

  const render = () => {
    if (layers.length === 0) return;
    row.textContent = layers[current]!.name;
    row.classList.toggle("neo-hidden", layers[current]!.alpha === 0);
    items.forEach(({ item, name, bar }, index) => {
      const { alpha } = layers[index]!;
      item.classList.toggle("neo-selected", index === current);
      item.classList.toggle("neo-hidden", alpha === 0);
      name.textContent = layers[index]!.name;
      // 表示は Java 版と同じく百分率を切り捨てる
      bar.textContent = `${Math.floor((alpha * 100) / MAX_LAYER_ALPHA)}%`;
      const filled = (alpha / MAX_LAYER_ALPHA) * 100;
      bar.style.background = `linear-gradient(to right, #000000 ${filled}%, transparent ${filled}%)`;
    });
  };

  const createItem = (layer: Layer) => {
    const item = document.createElement("div");
    item.className = "neo-layer-item";
    item.style.borderColor = frameColor;
    const name = document.createElement("div");
    name.className = "neo-layer-name";
    const bar = document.createElement("div");
    bar.className = "neo-layer-alpha";
    const visible = document.createElement("div");
    visible.className = "neo-layer-visible";
    item.append(name, bar, visible);

    name.addEventListener("click", () => {
      preview.hidden = true;
      current = layers.indexOf(latest(layer));
      render();
    });
    name.addEventListener("pointerenter", () => {
      if (!usePreview) return;
      actions.drawPreview(layer, preview);
      preview.hidden = false;
    });
    name.addEventListener("pointerleave", () => {
      preview.hidden = true;
    });
    // 名前を押したまま動かすと行が付いて動き、別の行で離すと「移動」「結合」を選べる
    name.addEventListener("pointerdown", (down) => {
      if (down.button !== 0) return;
      let dragging = false;
      const move = (event: PointerEvent) => {
        const dy = event.clientY - down.clientY;
        dragging ||= Math.abs(dy) > 2;
        if (dragging) item.style.transform = `translateY(${dy}px)`;
      };
      trackPointer(name, down, move, (up) => {
        item.style.transform = "";
        if (!dragging || up.type === "pointercancel") return;
        const target = items.find(({ item: row }) => {
          const rect = row.getBoundingClientRect();
          return up.clientY >= rect.top && up.clientY < rect.bottom;
        });
        const targetLayer = target ? layers[items.indexOf(target)]! : undefined;
        if (targetLayer && targetLayer.id !== layer.id) openDropMenu(layer, targetLayer, up);
      });
    });
    visible.addEventListener("click", () => toggleVisible(latest(layer)));
    const alphaAt = (event: PointerEvent) => {
      const rect = bar.getBoundingClientRect();
      const alpha = Math.floor(((event.clientX - rect.left) / rect.width) * MAX_LAYER_ALPHA);
      return Math.min(MAX_LAYER_ALPHA, Math.max(0, alpha));
    };
    bar.addEventListener("pointerdown", (event) => {
      current = layers.indexOf(latest(layer));
      let alpha = alphaAt(event);
      actions.previewAlpha(layer, alpha);
      trackPointer(bar, event, (moved) => {
        alpha = alphaAt(moved);
        actions.previewAlpha(layer, alpha);
      }, () => actions.setAlpha(layer, alpha));
    });
    return { item, name, bar };
  };

  /** 名前を離した位置に「移動」「結合」の一覧を開く */
  const openDropMenu = (source: Layer, target: Layer, at: PointerEvent) => {
    const layerWindow = win!;
    const menu = document.createElement("div");
    menu.className = "neo-list neo-layer-drop";
    const bounds = layerWindow.getBoundingClientRect();
    menu.style.left = `${at.clientX - bounds.left}px`;
    menu.style.top = `${at.clientY - bounds.top}px`;
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && menu.contains(event.target)) return;
      menu.remove();
      document.removeEventListener("pointerdown", close);
    };
    for (const [label, action] of [
      [messages().moveLayer, () => {
        current = layers.indexOf(latest(source));
        actions.move(source, target);
      }],
      [messages().mergeLayers, () => {
        actions.merge(source, target);
        current = layers.indexOf(latest(target));
        render();
      }],
    ] as const) {
      const item = document.createElement("div");
      item.className = "neo-menu-item";
      item.textContent = label;
      item.addEventListener("click", () => {
        menu.remove();
        document.removeEventListener("pointerdown", close);
        action();
      });
      menu.append(item);
    }
    layerWindow.append(menu);
    document.addEventListener("pointerdown", close);
  };

  /** レイヤーの増減に合わせて一覧の行を作り直す */
  const rebuild = () => {
    items = layers.map(createItem);
    // 上のレイヤーを上に並べる
    list!.replaceChildren(...[...items].reverse().map(({ item }) => item));
    render();
    if (win) keepInside(win);
  };

  const MENU: [string, () => void][] = [
    [messages().newLayer, actions.add],
    [
      messages().deleteLayer,
      () => {
        const layer = layers[current]!;
        if (layers.length < 2 || !window.confirm(messages().confirmDelete(layer.name))) return;
        actions.remove(layer);
      },
    ],
    [
      messages().mergeVisible,
      () => {
        if (window.confirm(messages().confirmMerge)) actions.mergeVisible(layers[current]!);
      },
    ],
    [
      messages().property,
      () => {
        const layer = layers[current]!;
        openLayerProperty(container, config, layer, (name, mode) => actions.setProperty(layer, name, mode));
      },
    ],
  ];

  const createMenuButton = (layerWindow: HTMLElement) => {
    const button = document.createElement("div");
    button.className = "neo-layer-menu";
    button.textContent = messages().menu;
    button.addEventListener("click", () => {
      const menu = document.createElement("div");
      menu.className = "neo-list";
      menu.style.top = `${button.offsetTop + button.offsetHeight}px`;
      const close = (event: PointerEvent) => {
        if (event.target instanceof Node && menu.contains(event.target)) return;
        menu.remove();
        document.removeEventListener("pointerdown", close);
      };
      const addItem = (content: (item: HTMLElement) => void, action: () => void) => {
        const item = document.createElement("div");
        item.className = "neo-menu-item";
        content(item);
        item.addEventListener("click", () => {
          menu.remove();
          document.removeEventListener("pointerdown", close);
          action();
        });
        menu.append(item);
      };
      for (const [label, action] of MENU) addItem((item) => (item.textContent = label), action);
      const separator = document.createElement("div");
      separator.className = "neo-menu-separator";
      menu.append(separator);
      addItem(
        (item) => {
          const check = document.createElement("input");
          check.type = "checkbox";
          check.checked = usePreview;
          item.append(check, messages().preview);
        },
        () => {
          usePreview = !usePreview;
        },
      );
      layerWindow.append(menu);
      document.addEventListener("pointerdown", close);
    });
    return button;
  };

  const createLayerWindow = () => {
    const layerWindow = createWindow("neo-layer-window", messages().layer, config, () => {
      layerWindow.hidden = true;
    });
    layerWindow.style.backgroundColor = config["window_color_bk"] ?? "#cfcfff";
    layerWindow.style.color = config["window_color_text"] ?? "#505078";
    list = document.createElement("div");
    layerWindow.append(createMenuButton(layerWindow), list, preview);
    container.append(layerWindow);
    rebuild();
    return layerWindow;
  };

  row.addEventListener("click", () => {
    if (!win) {
      win = createLayerWindow();
    } else {
      current = (current + 1) % layers.length;
      win.hidden = false;
      keepInside(win);
    }
    render();
  });
  row.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    toggleVisible(layers[current]!);
  });

  return {
    row,
    current: () => layers[current]!,
    update(next) {
      const selected = layers[current]?.id;
      const same = next.length === layers.length && next.every(({ id }, index) => id === layers[index]!.id);
      layers = next;
      // 選んでいたレイヤーが削除されたら、同じ位置のレイヤーを選ぶ
      const index = next.findIndex(({ id }) => id === selected);
      current = index >= 0 ? index : Math.min(current, next.length - 1);
      if (list && !same) rebuild();
      else render();
    },
  };
}
