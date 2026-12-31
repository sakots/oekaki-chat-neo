import { HEARTBEAT_INTERVAL } from '../shared/protocol.ts';
import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';

const SILENCE_LIMIT = HEARTBEAT_INTERVAL * 2.5;
const MAX_RETRY_DELAY = 5000;

/** 部屋への接続。切れたら、断られるまで自動でつなぎ直す */
export class Connection {
  readonly #join: ClientMessage;
  readonly #onMessage: (message: ServerMessage) => void | Promise<void>;
  readonly #onDisconnect: () => void;
  #socket: WebSocket | undefined;
  #silenceTimer = 0;
  #retryTimer = 0;
  #retryDelay = 500;
  /** 入室時の絵の展開を待つ間に届いた分も、届いた順に渡す */
  #handling = Promise.resolve();

  constructor(
    room: string,
    name: string,
    session: string,
    password: string,
    onMessage: (message: ServerMessage) => void | Promise<void>,
    onDisconnect: () => void,
  ) {
    this.#join = { type: 'join', room, name, session, password };
    this.#onMessage = onMessage;
    this.#onDisconnect = onDisconnect;
    this.#connect();
  }

  send(message: ClientMessage): void {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
  }

  /** 今の接続を捨てて、つなぎ直す */
  reconnect(): void {
    this.close();
    this.#onDisconnect();
    this.#retryTimer = window.setTimeout(() => this.#connect(), this.#retryDelay);
    this.#retryDelay = Math.min(this.#retryDelay * 2, MAX_RETRY_DELAY);
  }

  close(): void {
    clearTimeout(this.#silenceTimer);
    clearTimeout(this.#retryTimer);
    const socket = this.#socket;
    this.#socket = undefined;
    socket?.close();
  }

  #connect(): void {
    const socket = new WebSocket('/ws');
    this.#socket = socket;
    this.#watchSilence();
    // 捨てた接続に残っていた受信や切断の通知は扱わない
    socket.onopen = () => {
      if (socket === this.#socket) this.send(this.#join);
    };
    socket.onclose = () => {
      if (socket === this.#socket) this.reconnect();
    };
    socket.onmessage = ({ data }: MessageEvent<string>) => {
      if (socket === this.#socket) this.#watchSilence();
      this.#handling = this.#handling.then(() => {
        if (socket !== this.#socket) return;
        const message = JSON.parse(data) as ServerMessage;
        if (message.type === 'welcome') this.#retryDelay = 500;
        if (message.type === 'refused') this.close();
        return this.#onMessage(message);
      });
    };
  }

  /** 通信が途絶えても切断の通知は届かないことがあるので、受信の間隔で判断する */
  #watchSilence(): void {
    clearTimeout(this.#silenceTimer);
    this.#silenceTimer = window.setTimeout(() => this.reconnect(), SILENCE_LIMIT);
  }
}
