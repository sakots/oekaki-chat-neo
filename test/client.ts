import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before } from 'node:test';
import { WebSocket } from 'ws';
import { createServer } from '../src/server/server.ts';
import type { Options } from '../src/server/server.ts';
import type { Op, StrokeOp } from '../src/shared/op.ts';
import type { ChatMessage, ServerMessage } from '../src/shared/protocol.ts';

const servers: Server[] = [];
export let port = 0;

export async function start(options: Partial<Options>) {
  const server = createServer(new URL('../src/client/', import.meta.url), { addressHeader: 'x-test-address', ...options });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { port: (server.address() as AddressInfo).port, stop: server.stop };
}

export async function listen(options: Partial<Options>): Promise<number> {
  return (await start(options)).port;
}

before(async () => {
  port = await listen({});
});
after(() => {
  for (const client of Client.all) client.socket.terminate();
  for (const server of servers) server.close();
});

export const style = { layer: '0', tool: 0, draw: 0, color: '#000000', alpha: 255, size: 4, mask: null, texture: 0 };
export const op = (id: string, change: Partial<StrokeOp> = {}): StrokeOp => ({
  type: 'stroke', id, ...style, points: [0, 0, 10, 10], ...change,
});

export class Client {
  static readonly all: Client[] = [];
  readonly received: ServerMessage[] = [];
  readonly socket: WebSocket;

  /** 標準では、接続ごとに別の接続元とする */
  constructor(headers = {}, to = port) {
    this.socket = new WebSocket(`ws://127.0.0.1:${to}/ws`, { headers: { 'x-test-address': `client-${Client.all.length}`, ...headers } });
    this.socket.on('message', (data) => this.received.push(JSON.parse(String(data))));
    this.socket.on('error', () => {});
    Client.all.push(this);
  }

  send(message: unknown) {
    this.socket.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  draw(id: string, change?: Partial<StrokeOp>) {
    this.send({ type: 'op', op: op(id, change) });
  }

  async until(done: () => boolean) {
    while (!done()) {
      if (this.socket.readyState === WebSocket.CLOSED) throw new Error('接続が閉じた');
      await once(this.socket, 'message', { signal: AbortSignal.timeout(5000) });
    }
  }

  of<T extends ServerMessage['type']>(type: T) {
    return this.received.filter((message): message is Extract<ServerMessage, { type: T }> => message.type === type);
  }

  /** 履歴と、その後に届いた操作をつないだもの */
  ops(): Op[] {
    return [...this.of('welcome').flatMap(({ entries }) => entries.map(({ op }) => op)), ...this.of('op').map(({ op }) => op)];
  }

  chats(): ChatMessage[] {
    return [...this.of('welcome').flatMap(({ chats }) => chats), ...this.of('chat').map(({ chat }) => chat)];
  }

  async leave() {
    this.socket.close();
    await once(this.socket, 'close');
  }
}

let sessions = 0;

export async function join(room: string, name = '名前', session = `session-${sessions++}`, { headers = {}, to = port, password = '', title = '', listed = true } = {}) {
  const client = new Client(headers, to);
  await once(client.socket, 'open');
  client.send({ type: 'join', room, name, session, password, title, listed });
  await client.until(() => client.received.length > 0);
  return client;
}
