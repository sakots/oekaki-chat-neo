import { messages } from "./i18n.ts";

/** 描画画面の上端に「進む」「戻る」「塗潰し」のバーを置く。`extras` はその右に並べる。 */
export function createTopbar(
  container: HTMLElement,
  actions: { fill: () => void },
  extras: HTMLElement,
): void {
  const bar = document.createElement("div");
  bar.id = "neo-topbar";
  for (const [label, action] of [[messages().fill, actions.fill]] as const) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", action);
    bar.append(button);
  }
  bar.append(extras);
  container.append(bar);
}
