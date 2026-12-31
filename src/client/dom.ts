export function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id} がありません`);
  return found as T;
}

/** 一覧を入れ替える。空なら `empty` を出す */
export function fill(id: string, empty: string, rows: readonly HTMLElement[]): void {
  const none = document.createElement('li');
  none.textContent = empty;
  element(id).replaceChildren(...(rows.length > 0 ? rows : [none]));
}

export function roomLink(id: string, title: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.href = `/room/${id}`;
  link.textContent = title || id;
  return link;
}
