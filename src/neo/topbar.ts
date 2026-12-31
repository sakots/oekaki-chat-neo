import { messages } from "./i18n.ts";

/** 描画画面の上端に「進む」「戻る」「塗潰し」のバーを置き、取り消し・やり直しのショートカットを受ける。`extras` はその右に並べる。 */
export function createTopbar(
  container: HTMLElement,
  actions: { undo: () => void; redo: () => void; fill: () => void },
  extras: HTMLElement,
): void {
  const bar = document.createElement("div");
  bar.id = "neo-topbar";
  for (const [label, action] of [
    [messages().redo, actions.redo],
    [messages().undo, actions.undo],
    [messages().fill, actions.fill],
  ] as const) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", action);
    bar.append(button);
  }
  bar.append(extras);
  container.append(bar);

  // neo と同じく、Ctrl+Z・Ctrl+U で取り消し、Ctrl+Y・Ctrl+Alt+Z でやり直す
  document.addEventListener("keydown", (event) => {
    const { target } = event;
    if (target instanceof HTMLInputElement && !["button", "checkbox"].includes(target.type)) return;
    if (!event.ctrlKey || event.shiftKey) return;
    const key = event.key.toLowerCase();
    if (!event.altKey && (key === "z" || key === "u")) actions.undo();
    else if ((!event.altKey && key === "y") || (event.altKey && key === "z")) actions.redo();
    else return;
    event.preventDefault();
  });
}
