import type { ListedRoom } from '../shared/protocol.ts';
import { element, fill, roomLink } from './dom.ts';
import { randomId } from './id.ts';

const REFRESH_INTERVAL = 5000;

/** 部屋を作るか選ぶ、トップページ */
export function setUpLobby(): void {
  const error = element('lobby-error');
  /** 最後に表示した内容。変わらなければ、押しかけのリンクを入れ替えない */
  let shown = '';

  async function refresh(): Promise<void> {
    try {
      const response = await fetch('/rooms');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      error.textContent = '';
      if (text === shown) return;
      shown = text;
      const rooms: ListedRoom[] = JSON.parse(text);
      fill('lobby-rooms', '部屋はまだありません。', rooms.map(({ id, members }) => {
        const item = document.createElement('li');
        item.append(roomLink(id), `${members}人`);
        return item;
      }));
    } catch {
      error.textContent = '部屋の一覧を読み込めません。';
    }
  }

  element('lobby').hidden = false;
  element('create-room').onclick = () => location.assign(`/room/${randomId()}`);
  setInterval(() => {
    if (!document.hidden) void refresh();
  }, REFRESH_INTERVAL);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refresh();
  });
  void refresh();
}
