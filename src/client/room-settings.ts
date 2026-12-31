import type { RoomSettings } from '../shared/protocol.ts';

const keyOf = (room: string) => `oekaki-chat-neo:room:${room}`;

/** 部屋の設定。サーバーの再起動の後に同じ設定で作り直せるように、タブに残す */
export const roomSettings = {
  get(room: string): RoomSettings {
    const saved = sessionStorage.getItem(keyOf(room));
    return saved === null ? { title: '' } : JSON.parse(saved) as RoomSettings;
  },
  keep: (room: string, settings: RoomSettings) => sessionStorage.setItem(keyOf(room), JSON.stringify(settings)),
};
