import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { Room } from '../src/server/room.ts';
import { createServer } from '../src/server/server.ts';
import { MAX_MEMBERS } from '../src/shared/protocol.ts';
import type { ChatMessage, DrawOp, SequencedOp, ServerMessage } from '../src/shared/protocol.ts';

const server = createServer(new URL('../src/client/', import.meta.url));
let port = 0;

before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  port = (server.address() as AddressInfo).port;
});
after(() => {
  for (const client of Client.all) client.socket.terminate();
  server.close();
});

const op = (id: string, change: Partial<DrawOp> = {}): DrawOp => ({
  id,
  tool: 'pen',
  color: '#000000',
  size: 4,
  points: [0, 0, 10, 10],
  ...change,
});

class Client {
  static readonly all: Client[] = [];
  readonly received: ServerMessage[] = [];
  readonly socket: WebSocket;

  constructor(headers = {}) {
    this.socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    this.socket.on('message', (data) => this.received.push(JSON.parse(String(data))));
    this.socket.on('error', () => {});
    Client.all.push(this);
  }

  send(message: unknown) {
    this.socket.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  draw(id: string, change?: Partial<DrawOp>) {
    this.send({ type: 'draw', op: op(id, change) });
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
  ops(): SequencedOp[] {
    return [...this.of('welcome').flatMap(({ ops }) => ops), ...this.of('draw').map(({ op }) => op)];
  }

  chats(): ChatMessage[] {
    return [...this.of('welcome').flatMap(({ chats }) => chats), ...this.of('chat').map(({ chat }) => chat)];
  }

  async leave() {
    this.socket.close();
    await once(this.socket, 'close');
  }
}

async function join(room: string, name = '名前') {
  const client = new Client();
  await once(client.socket, 'open');
  client.send({ type: 'join', room, name });
  await client.until(() => client.received.length > 0);
  return client;
}

test('同時に描いても、途中で入室しても、全員に同じ順序で届く', async () => {
  const [a, b] = await Promise.all([join('order'), join('order')]);
  let late: Promise<Client> | undefined;
  for (let i = 0; i < 100; i++) {
    a.draw(`a-${i}`);
    b.draw(`b-${i}`, { tool: 'eraser' });
    if (i === 50) late = join('order');
    if (i % 10 === 0) await new Promise((resolve) => setImmediate(resolve));
  }
  const c = await late!;
  for (const client of [a, b, c]) await client.until(() => client.ops().length >= 200);

  assert.deepEqual(a.ops().map(({ seq }) => seq), Array.from({ length: 200 }, (_, i) => i + 1));
  assert.deepEqual(b.ops(), a.ops());
  assert.deepEqual(c.ops(), a.ops());
});

test('同じIDの操作は再接続の後でも1回だけ受理する', async () => {
  const first = await join('resend');
  first.draw('x-1');
  await first.until(() => first.ops().length === 1);
  await first.leave();

  const second = await join('resend');
  second.draw('x-1');
  second.draw('x-2');
  await second.until(() => second.ops().length === 2);
  assert.deepEqual(second.ops().map(({ id }) => id), ['x-1', 'x-2']);
});

test('発言は表示名付きで、同じ部屋の全員に届く', async () => {
  const [a, b] = await Promise.all([join('talk', 'あ'), join('talk', 'い')]);
  a.send({ type: 'chat', id: 'a-1', text: 'やあ' });
  await a.until(() => a.chats().length === 1);
  b.send({ type: 'chat', id: 'b-1', text: 'どうも' });
  for (const client of [a, b]) await client.until(() => client.chats().length === 2);
  assert.deepEqual(a.chats().map(({ name, text }) => [name, text]), [['あ', 'やあ'], ['い', 'どうも']]);
  assert.deepEqual(b.chats(), a.chats());
});

test('会話だけの部屋も全員の退室後に残り、再送された発言は重複しない', async () => {
  const first = await join('talk-again');
  first.send({ type: 'chat', id: 'x-1', text: '1' });
  await first.until(() => first.chats().length === 1);
  await first.leave();

  const second = await join('talk-again');
  second.send({ type: 'chat', id: 'x-1', text: '1' });
  second.send({ type: 'chat', id: 'x-2', text: '2' });
  await second.until(() => second.chats().length === 2);
  assert.deepEqual(second.chats().map(({ id }) => id), ['x-1', 'x-2']);
});

test('続けて送りすぎた発言は断る', async () => {
  const client = await join('talk-flood');
  for (let i = 0; i < 20; i++) client.send({ type: 'chat', id: `f-${i}`, text: 'a' });
  await client.until(() => client.chats().length + client.of('rejected').length === 20);
  assert.ok(client.of('rejected').length > 0);
});

test('会話の履歴は直近200件を保持する', () => {
  const room = new Room();
  for (let i = 0; i < 201; i++) room.chat({ id: `${i}`, name: 'n', text: 't', at: 0 });
  let welcome = '';
  room.join((data) => (welcome = data));
  const { chats } = JSON.parse(welcome);
  assert.deepEqual([chats.length, chats[0].id, chats[199].id], [200, '1', '200']);
});

test('別の部屋には描画も会話も届かない', async () => {
  const [a, b] = await Promise.all([join('room-a'), join('room-b')]);
  a.send({ type: 'chat', id: 'a-0', text: 'a' });
  a.draw('a-1');
  await a.until(() => a.ops().length === 1);
  b.draw('b-1');
  await b.until(() => b.ops().length === 1);
  assert.deepEqual(b.ops().map(({ id }) => id), ['b-1']);
  assert.equal(b.chats().length, 0);
});

test('不正なデータを送った接続を閉じる', async () => {
  const invalid = ['{', { type: 'draw', op: op('bad', { size: 999 }) }, { type: 'join', room: 'other', name: 'n' }];
  for (const message of invalid) {
    const client = await join('invalid');
    client.send(message);
    await once(client.socket, 'close', { signal: AbortSignal.timeout(5000) });
    assert.equal(client.of('refused').length, 1);
  }
  assert.equal((await join('invalid')).ops().length, 0);
});

test('入室する前の描画を断る', async () => {
  const client = new Client();
  await once(client.socket, 'open');
  client.draw('early');
  await once(client.socket, 'close', { signal: AbortSignal.timeout(5000) });
});

test('送信頻度の上限を超えた操作は誰にも届かない', async () => {
  const [a, b] = await Promise.all([join('flood'), join('flood')]);
  for (let i = 0; i < 900; i++) a.draw(`f-${i}`);
  await a.until(() => a.ops().length + a.of('rejected').length === 900);
  assert.ok(a.of('rejected').length > 0);
  await b.until(() => b.ops().length === a.ops().length);
  assert.deepEqual(b.ops(), a.ops());
});

test('定員を超えた入室を断る', async () => {
  await Promise.all(Array.from({ length: MAX_MEMBERS }, () => join('crowd')));
  const extra = await join('crowd');
  assert.equal(extra.received[0]?.type, 'refused');
});

test('別のサイトからの接続を断る', async () => {
  const foreign = new Client({ Origin: 'http://example.com' });
  await assert.rejects(once(foreign.socket, 'open'), /401/);
  const same = new Client({ Origin: `http://127.0.0.1:${port}` });
  await once(same.socket, 'open');
});

test('履歴の上限に達した部屋は操作を受理しない', () => {
  const room = new Room(200);
  assert.equal(room.draw(op('1')), 'accepted');
  assert.equal(room.draw(op('2')), 'accepted');
  assert.equal(room.draw(op('3')), 'full');
});

test('部屋のURLで画面を返し、知らないURLは404にする', async () => {
  const status = async (path: string) => (await fetch(`http://127.0.0.1:${port}${path}`)).status;
  assert.equal(await status('/'), 200);
  assert.equal(await status('/room/abc'), 200);
  assert.equal(await status('/room/a/b'), 404);
  assert.equal(await status('/../package.json'), 404);
  assert.equal(await status('/main.ts'), 404);
});
