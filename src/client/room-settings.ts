import type { RoomSettings } from '../shared/protocol.ts';

const keyOf = (room: string) => `oekaki-chat-neo:room:${room}`;

/** 部屋の設定。作る画面を通さない部屋は、知らないうちに公開しないように一覧に出さない。サーバーに残っていないときに同じ設定で作り直せるように、タブに残す */
export const roomSettings = {
  get(room: string): RoomSettings {
    const saved = sessionStorage.getItem(keyOf(room));
    return saved === null ? { title: '', listed: false } : JSON.parse(saved) as RoomSettings;
  },
  keep: (room: string, settings: RoomSettings) => sessionStorage.setItem(keyOf(room), JSON.stringify(settings)),
};
