/** サーバーが、自分を起動した管理ウィンドウに伝えること */
export type Notice =
  | { type: 'listening'; urls: string[] }
  /** 閉じている間は null */
  | { type: 'public'; url: string | null };
