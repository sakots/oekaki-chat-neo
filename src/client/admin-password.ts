const KEY = 'oekaki-chat-neo:admin';

/** サーバーが正しいと認めた運営者の合言葉。管理画面と部屋を行き来する間だけ、タブに残す */
export const adminPassword = {
  get: () => sessionStorage.getItem(KEY) ?? '',
  keep: (password: string) => sessionStorage.setItem(KEY, password),
  forget: () => sessionStorage.removeItem(KEY),
};
