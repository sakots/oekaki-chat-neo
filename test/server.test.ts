import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { bake, unpack } from '../src/server/bake.ts';
import type { Bake } from '../src/server/baker.ts';
import { BATCH, MAX_WAITING, Room } from '../src/server/room.ts';
import { createServer } from '../src/server/server.ts';
import type { Options } from '../src/server/server.ts';
import type { Op, PictureOp, StrokeOp } from '../src/shared/op.ts';
import { Picture } from '../src/shared/picture.ts';
import { MAX_MEMBERS, WINDOW } from '../src/shared/protocol.ts';
import type { ChatMessage, ServerMessage } from '../src/shared/protocol.ts';
import { createRandom, randomOp } from './random-ops.ts';

const servers: Server[] = [];
let port = 0;

async function listen(options: Partial<Options>): Promise<number> {
  const server = createServer(new URL('../src/client/', import.meta.url), { addressHeader: 'x-test-address', ...options });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

before(async () => {
  port = await listen({});
});
after(() => {
  for (const client of Client.all) client.socket.terminate();
  for (const server of servers) server.close();
});

const bakeNow: Bake = async (baked, ops) => bake(baked, ops);

const style = { layer: '0', tool: 0, draw: 0, color: '#000000', alpha: 255, size: 4, mask: null, texture: 0 };
const op = (id: string, change: Partial<StrokeOp> = {}): StrokeOp => ({
  type: 'stroke', id, ...style, points: [0, 0, 10, 10], ...change,
});

class Client {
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

async function join(room: string, name = '名前', session = `session-${sessions++}`, { headers = {}, to = port, password = '' } = {}) {
  const client = new Client(headers, to);
  await once(client.socket, 'open');
  client.send({ type: 'join', room, name, session, password });
  await client.until(() => client.received.length > 0);
  return client;
}

test('同時に描いても、途中で入室しても、全員に同じ順序で届く', async () => {
  const [a, b] = await Promise.all([join('order'), join('order')]);
  let late: Promise<Client> | undefined;
  for (let i = 0; i < 50; i++) {
    a.draw(`a-${i}`);
    b.draw(`b-${i}`, { tool: 15 });
    if (i === 25) late = join('order');
    if (i % 10 === 0) await new Promise((resolve) => setImmediate(resolve));
  }
  const c = await late!;
  for (const client of [a, b, c]) await client.until(() => client.ops().length === 100);

  assert.deepEqual(a.of('op').map(({ seq }) => seq), Array.from({ length: 100 }, (_, i) => i + 1));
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
  const room = new Room(bakeNow);
  for (let i = 0; i < 201; i++) room.chat({ id: `${i}`, name: 'n', text: 't', at: 0 });
  let welcome = '';
  room.join('s', (data) => (welcome = data));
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
  const invalid = ['{', { type: 'op', op: op('bad', { size: 999 }) }, { type: 'join', room: 'other', name: 'n', session: 's', password: '' }];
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
  for (let i = 0; i < 200; i++) a.draw(`f-${i}`);
  await a.until(() => a.ops().length + a.of('rejected').length === 200);
  assert.ok(a.of('rejected').length > 0);
  await b.until(() => b.ops().length === a.ops().length);
  assert.deepEqual(b.ops(), a.ops());
});

test('定員を超えた入室を断る', async () => {
  await Promise.all(Array.from({ length: MAX_MEMBERS }, () => join('crowd')));
  const extra = await join('crowd');
  assert.equal(extra.received[0]?.type, 'refused');
});

test('1つの接続元の接続が上限に達しても、別の接続元は接続でき、切断すると空く', async () => {
  const to = await listen({ maxConnectionsPerAddress: 2 });
  const from = (address: string) => new Client({ 'x-test-address': address }, to);
  const [first, second] = [from('a'), from('a')];
  await Promise.all([once(first.socket, 'open'), once(second.socket, 'open')]);
  await assert.rejects(once(from('a').socket, 'open'), /429/);
  await once(from('b').socket, 'open');
  await first.leave();
  await once(from('a').socket, 'open');
});

test('入室しない接続を閉じ、入室した接続は閉じない', async () => {
  const to = await listen({ joinTimeout: 100 });
  const [idle, active] = [new Client({}, to), new Client({}, to)];
  await Promise.all([once(idle.socket, 'open'), once(active.socket, 'open')]);
  active.send({ type: 'join', room: 'r', name: 'n', session: 's', password: '' });
  await once(idle.socket, 'close', { signal: AbortSignal.timeout(5000) });
  active.draw('a');
  await active.until(() => active.ops().length === 1);
});

test('合言葉を設定したサーバーでは、部屋を作るときだけ合言葉を求め、使われる前の部屋も残す', async () => {
  const to = await listen({ adminPassword: 'ひらけごま' });
  for (const password of ['', 'ちがう']) {
    const [answer] = (await join('p', 'n', 's', { to, password })).of('refused');
    assert.equal(answer?.needsPassword, true);
  }
  const owner = await join('p', 'n', 's', { to, password: 'ひらけごま' });
  assert.equal(owner.of('welcome').length, 1);
  await owner.leave();
  assert.equal((await join('p', 'n', 's', { to })).of('welcome').length, 1);
});

test('1つの接続元が続けて作れる部屋の数を制限し、ある部屋への入室は断らない', async () => {
  const headers = { 'x-test-address': 'creator' };
  for (let i = 0; i < 5; i++) assert.equal((await join(`made-${i}`, 'n', 's', { headers })).of('welcome').length, 1);
  assert.equal((await join('made-5', 'n', 's', { headers })).of('refused').length, 1);
  assert.equal((await join('made-0', 'n', 's', { headers })).of('welcome').length, 1);
});

test('絵のある部屋は、誰もいないまま期限が過ぎたら破棄する', (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const room = new Room(bakeNow);
  const member = () => {};
  room.join('s', member);
  room.submit(op('1'), 0);
  now += 5000;
  assert.equal(room.isDisposable(100, 0), false);
  room.leave(member);
  assert.equal(room.isDisposable(100, 0), false);
  now += 100;
  assert.equal(room.isDisposable(100, 0), true);
});

test('別のサイトからの接続を断る', async () => {
  const foreign = new Client({ Origin: 'http://example.com' });
  await assert.rejects(once(foreign.socket, 'open'), /401/);
  const same = new Client({ Origin: `http://127.0.0.1:${port}` });
  await once(same.socket, 'open');
});

test('途中の線は他の人だけに中継し、切断したら取り消す', async () => {
  const [a, b] = await Promise.all([join('live'), join('live')]);
  a.send({ type: 'live', id: 'l-1', style, points: [1, 1] });
  a.send({ type: 'live', id: 'l-1', points: [2, 2] });
  a.send({ type: 'live', id: 'other', points: [3, 3] });
  await b.until(() => b.of('live').length === 2);
  assert.deepEqual(b.of('live').map(({ id, points }) => [id, points]), [['l-1', [1, 1]], ['l-1', [2, 2]]]);
  await a.leave();
  await b.until(() => b.of('cancel').length === 1);
  assert.deepEqual([b.of('cancel')[0]!.id, a.of('live').length], ['l-1', 0]);
});

test('確定した線は、切断しても取り消さない', async () => {
  const [a, b] = await Promise.all([join('live-done'), join('live-done')]);
  a.send({ type: 'live', id: 'l-1', style, points: [0, 0] });
  a.draw('l-1');
  await a.until(() => a.ops().length === 1);
  await a.leave();
  b.draw('b-1');
  await b.until(() => b.ops().length === 2);
  assert.equal(b.of('cancel').length, 0);
});

test('古い操作を焼き込んだ後に入室しても、最初から描いた絵と一致する', async () => {
  const room = new Room(bakeNow);
  const expected = new Picture();
  const random = createRandom(3);
  const ops: PictureOp[] = [{ type: 'add', id: 'extra' }, { type: 'remove', id: 'r', layer: '1' }];
  for (let i = 0; i < WINDOW + BATCH + 60; i++) ops.push(randomOp(random, `b-${i}`, ['0', 'extra']));
  for (const op of ops) {
    room.submit(op, 1);
    expected.apply(op);
  }
  await new Promise(setImmediate);
  let welcome = '';
  room.join('s', (data) => (welcome = data));
  const { seq, baked, entries: recent } = JSON.parse(welcome) as Extract<ServerMessage, { type: 'welcome' }>;
  assert.equal(seq, ops.length);
  assert.ok(recent.length < ops.length);
  const picture = unpack(baked!);
  for (const { op } of recent) picture.apply(op);
  assert.deepEqual(picture.state, expected.state);
  for (const { id } of expected.state.layers) {
    assert.ok(Buffer.from(picture.pixelsOf(id).buffer).equals(Buffer.from(expected.pixelsOf(id).buffer)));
  }
});

test('自分の操作だけを取り消せて、後から入室した人にも伝わる', async () => {
  const [a, b] = await Promise.all([join('undo', 'a', 'secret-a'), join('undo', 'b', 'secret-b')]);
  a.draw('a-1');
  await b.until(() => b.ops().length === 1);
  b.send({ type: 'op', op: { type: 'undo', id: 'u-1', target: 'a-1' } });
  await b.until(() => b.of('rejected').length === 1);

  await a.leave();
  // 同じ合言葉で入り直すと、前の操作を取り消せる
  const again = await join('undo', 'a', 'secret-a');
  const { entries } = again.of('welcome')[0]!;
  assert.deepEqual(entries.map(({ mine, active }) => [mine, active]), [[true, true]]);
  again.send({ type: 'op', op: { type: 'undo', id: 'u-2', target: 'a-1' } });
  await b.until(() => b.ops().length === 2);
  const late = await join('undo');
  assert.deepEqual(late.of('welcome')[0]!.entries.map(({ active }) => active), [false]);
  assert.ok(!JSON.stringify([...late.received, ...b.received]).includes('secret-a'));
});

test('取り消せない指定を断る', () => {
  const room = new Room(bakeNow);
  room.submit(op('1'), 1);
  room.submit({ type: 'add', id: '2' }, 1);
  assert.ok(room.submit({ type: 'redo', id: '3', target: '1' }, 1));
  assert.ok(room.submit({ type: 'undo', id: '4', target: '2' }, 1));
  assert.ok(room.submit({ type: 'undo', id: '5', target: 'none' }, 1));
  assert.equal(room.submit({ type: 'undo', id: '6', target: '1' }, 1), undefined);
  assert.ok(room.submit({ type: 'undo', id: '7', target: '1' }, 1));
  assert.equal(room.submit({ type: 'redo', id: '8', target: '1' }, 1), undefined);
});

test('取り消したまま古くなった操作は、焼き込んだ絵に入れない', async () => {
  const room = new Room(bakeNow);
  room.submit(op('undone'), 1);
  room.submit({ type: 'undo', id: 'u', target: 'undone' }, 1);
  for (let i = 0; i < WINDOW + BATCH; i++) room.submit({ type: 'alpha', id: `${i}`, layer: '0', alpha: i % 256 }, 1);
  await new Promise(setImmediate);
  let welcome = '';
  room.join('s', (data) => (welcome = data));
  const { baked, entries } = JSON.parse(welcome);
  assert.deepEqual(baked.layers, []);
  assert.ok(entries.every(({ op }: { op: Op }) => op.id !== 'undone'));
  assert.ok(room.submit({ type: 'redo', id: 'r', target: 'undone' }, 1));
});

test('焼き込みを待つ間も入室でき、追いつかなければ操作を断り、終われば受け付ける', async () => {
  let finish = () => {};
  const room = new Room((baked, ops) => new Promise((resolve) => (finish = () => resolve(bake(baked, ops)))));
  const draw = (i: number) => room.submit({ type: 'alpha', id: `${i}`, layer: '0', alpha: i % 256 }, 1);
  for (let i = 0; i < WINDOW + MAX_WAITING; i++) assert.equal(draw(i), undefined);
  assert.ok(draw(-1));
  // 焼き込みを待っているだけの操作も、取り消せない
  assert.ok(room.submit({ type: 'undo', id: 'u', target: '0' }, 1));
  let welcome = '';
  room.join('s', (data) => (welcome = data));
  assert.equal(JSON.parse(welcome).entries.length, WINDOW + MAX_WAITING);
  finish();
  await new Promise(setImmediate);
  assert.equal(draw(-2), undefined);
});

test('1人の重い操作は断るが、別の接続元の操作は受け付ける', async () => {
  const [a, b] = await Promise.all([join('heavy'), join('heavy')]);
  const points = Array.from({ length: 16 }, (_, i) => (i % 2 === 0 ? (i % 4) * 600 : 400));
  for (let i = 0; i < 40; i++) a.draw(`h-${i}`, { tool: 1, size: 17, points });
  await a.until(() => a.ops().length + a.of('rejected').length === 40);
  assert.ok(a.of('rejected').length > 0);
  b.draw('b-1');
  await b.until(() => b.ops().some(({ id }) => id === 'b-1'));
});

test('メモリの上限に達したら、新しい部屋と操作を断り、すでにある絵は残す', async () => {
  const to = await listen({ maxMemory: 3000 });
  const a = await join('full', 'n', 's', { to });
  for (let i = 0; i < 40; i++) a.draw(`f-${i}`);
  await a.until(() => a.ops().length + a.of('rejected').length === 40);
  assert.ok(a.ops().length > 0 && a.of('rejected').length > 0);
  assert.equal((await join('another', 'n', 's', { to })).of('refused').length, 1);
  assert.deepEqual((await join('full', 'n', 's', { to })).ops(), a.ops());
});

test('レイヤーの枚数を1〜10枚に保つ', () => {
  const room = new Room(bakeNow);
  for (let i = 0; i < 8; i++) assert.equal(room.submit({ type: 'add', id: `l${i}` }, 1), undefined);
  assert.ok(room.submit({ type: 'add', id: 'over' }, 1));
  for (const layer of ['0', '1', 'l0', 'l1', 'l2', 'l3', 'l4', 'l5', 'l6']) {
    assert.equal(room.submit({ type: 'remove', id: `r-${layer}`, layer }, 1), undefined);
  }
  assert.ok(room.submit({ type: 'remove', id: 'last', layer: 'l7' }, 1));
});

test('部屋のURLで画面を返し、知らないURLは404にする', async () => {
  const status = async (path: string) => (await fetch(`http://127.0.0.1:${port}${path}`)).status;
  assert.equal(await status('/'), 200);
  assert.equal(await status('/room/abc'), 200);
  assert.equal(await status('/room/a/b'), 404);
  assert.equal(await status('/../package.json'), 404);
  assert.equal(await status('/main.ts'), 404);
});
