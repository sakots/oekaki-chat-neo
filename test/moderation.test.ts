import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import type { ServerMessage } from '../src/shared/protocol.ts';
import { Client, join, listen } from './client.ts';

type Overview = Extract<ServerMessage, { type: 'overview' }>;

const adminPassword = 'correct horse battery';
const from = (address: string) => ({ 'x-test-address': address });

async function open() {
  const to = await listen({ adminPassword });
  const admin = await join('r', '運営', 'admin', { to, password: adminPassword });
  return { to, admin };
}

async function admit(to: number, password: string) {
  const page = new Client({}, to);
  await once(page.socket, 'open');
  page.send({ type: 'admin', password });
  await page.until(() => page.received.length > 0);
  return page;
}

test('運営者でない人の管理の操作は受理せず、接続を閉じる', async () => {
  const { to, admin } = await open();
  for (const message of [{ type: 'people' }, { type: 'ban', by: 0, erase: true }, { type: 'removeChat', id: 'x' }]) {
    const guest = await join('r', 'n', 's', { to });
    guest.send(message);
    await once(guest.socket, 'close', { signal: AbortSignal.timeout(5000) });
  }
  admin.draw('a-1');
  await admin.until(() => admin.ops().length === 1);
});

test('追い出した人は、退室した後でも、どの部屋にも入れなくなり、他の人は残る', async () => {
  const { to, admin } = await open();
  await join('other', '運営', 'admin', { to, password: adminPassword });
  const troll = await join('r', '荒らし', 'troll', { to, headers: from('bad') });
  const elsewhere = await join('other', '荒らし', 'troll', { to, headers: from('bad') });
  const friend = await join('r', '友だち', 'friend', { to });
  troll.draw('t-1');
  await friend.until(() => friend.ops().length === 1);
  await troll.leave();
  admin.send({ type: 'people' });
  await admin.until(() => admin.of('people').length === 1);
  const person = admin.of('people')[0]!.people.find(({ name }) => name === '荒らし')!;
  assert.deepEqual([person.online, person.drawn], [false, 1]);

  admin.send({ type: 'ban', by: person.by, erase: false });
  await once(elsewhere.socket, 'close', { signal: AbortSignal.timeout(5000) });
  // 切れてすぐに追い出しても、一覧からは待たずに消える
  await friend.until(() => friend.of('members').at(-1)?.members.length === 2);
  for (const room of ['r', 'other']) {
    assert.equal((await join(room, '別名', 'new', { to, headers: from('bad') })).of('refused').length, 1);
  }
  friend.draw('f-1');
  await friend.until(() => friend.ops().length === 2);
});

test('絵と発言も消すと、その人の分だけが消え、後から入室した人にも出ない', async () => {
  const { to, admin } = await open();
  const troll = await join('r', '荒らし', 'troll', { to });
  const friend = await join('r', '友だち', 'friend', { to });
  friend.draw('f-1');
  troll.draw('t-1');
  troll.draw('t-2');
  troll.send({ type: 'op', op: { type: 'clear', id: 't-3' } });
  troll.send({ type: 'chat', id: 'tc', text: '悪口' });
  friend.send({ type: 'chat', id: 'fc', text: 'こんにちは' });
  await admin.until(() => admin.ops().length === 4 && admin.chats().length === 2);
  admin.send({ type: 'ban', by: admin.chats().find(({ id }) => id === 'tc')!.by, erase: true });
  await friend.until(() => friend.of('erased').length === 1);

  assert.equal(friend.of('erased')[0]!.by, 1);
  // 画面では、退室の知らせも一緒に消える
  const order = friend.received.map(({ type }) => type);
  assert.ok(order.lastIndexOf('members') < order.indexOf('erased'));
  const undone = friend.ops().flatMap((op) => (op.type === 'undo' ? [op.target] : []));
  assert.deepEqual(undone, ['t-3', 't-2', 't-1']);
  const [late] = (await join('r', 'n', 's', { to })).of('welcome');
  assert.deepEqual(late!.entries.filter(({ active }) => active).map(({ op }) => op.id), ['f-1']);
  assert.deepEqual(late!.chats.map(({ id }) => id), ['fc']);
});

test('発言を1つ消すと、全員に伝わり、後から入室した人にも出ない', async () => {
  const { to, admin } = await open();
  const guest = await join('r', '客', 'guest', { to });
  guest.send({ type: 'chat', id: 'c-1', text: '1' });
  guest.send({ type: 'chat', id: 'c-2', text: '2' });
  await admin.until(() => admin.chats().length === 2);
  admin.send({ type: 'removeChat', id: 'c-1' });
  await guest.until(() => guest.of('chatRemoved').length === 1);
  assert.equal(guest.of('chatRemoved')[0]!.id, 'c-1');
  assert.deepEqual((await join('r', 'n', 's', { to })).chats().map(({ id }) => id), ['c-2']);
});

test('運営者と同じIPの人を追い出しても、運営者は入室でき、相手の接続だけが切れる', async () => {
  const to = await listen({ adminPassword });
  const headers = from('home');
  const admin = await join('r', '運営', 'admin', { to, headers, password: adminPassword });
  const family = await join('r', '家族', 'family', { to, headers });
  const other = await join('r', '別の家族', 'other', { to, headers });
  admin.send({ type: 'ban', by: 1, erase: false });
  await once(family.socket, 'close', { signal: AbortSignal.timeout(5000) });
  other.draw('o-1');
  await other.until(() => other.ops().length === 1);
  assert.equal((await join('r', '家族', 'family', { to, headers })).of('welcome').length, 1);
});

test('運営者は、追い出せず、満員の部屋にも入れて、発言に印が付く', async () => {
  const { to, admin } = await open();
  await Promise.all(Array.from({ length: 29 }, () => join('r', '運営', undefined, { to })));
  assert.equal((await join('r', 'n', 's', { to })).of('refused').length, 1);
  const second = await join('r', '運営', 'second', { to, password: adminPassword });
  admin.send({ type: 'ban', by: 0, erase: true });
  await admin.until(() => admin.of('notice').length === 1);
  second.send({ type: 'chat', id: 'c', text: 'a' });
  await admin.until(() => admin.chats().length === 1);
  assert.equal(admin.chats()[0]!.admin, true);
});

test('違う合言葉では、ある部屋にも入れない', async () => {
  const { to } = await open();
  assert.equal((await join('r', 'n', 's', { to, password: 'wrong' })).of('refused')[0]?.needsPassword, true);
});

test('通報が管理画面に届き、部屋の削除で全員が出され、入室禁止を解除できる', async (t) => {
  t.mock.method(console, 'log', () => {});
  const { to, admin } = await open();
  const guest = await join('r', '客', 'guest', { to });
  const troll = await join('r', '荒らし', 'troll', { to, headers: from('bad') });
  guest.send({ type: 'report', text: '荒らしがいます' });
  await guest.until(() => guest.of('notice').length === 1);
  admin.send({ type: 'ban', by: 2, erase: false });
  await once(troll.socket, 'close', { signal: AbortSignal.timeout(5000) });

  const page = await admit(to, adminPassword);
  const [{ rooms, bans, reports }] = page.of('overview') as [Overview];
  assert.deepEqual(rooms.map(({ id, members }) => [id, members]), [['r', 2]]);
  assert.deepEqual(bans.map(({ address, name, room }) => [address, name, room]), [['bad', '荒らし', 'r']]);
  assert.deepEqual(reports.map(({ room, name, by, text }) => [room, name, by, text]), [['r', '客', 1, '荒らしがいます']]);

  page.send({ type: 'unban', address: 'bad' });
  page.send({ type: 'dismissReport', id: reports[0]!.id });
  await page.until(() => page.of('overview').length === 3);
  assert.equal((await join('r', '反省', 'troll', { to, headers: from('bad') })).of('welcome').length, 1);

  page.send({ type: 'closeRoom', room: 'r' });
  await once(guest.socket, 'close', { signal: AbortSignal.timeout(5000) });
  await page.until(() => page.of('overview').length === 4);
  const last = page.of('overview')[3]!;
  assert.deepEqual([last.rooms, last.bans, last.reports], [[], [], []]);
  assert.equal((await join('r', '客', 'guest', { to })).of('refused').length, 1);
});

test('続けて送りすぎた通報は断る', async (t) => {
  t.mock.method(console, 'log', () => {});
  const { to } = await open();
  const guest = await join('r', '客', 'guest', { to });
  for (let i = 0; i < 4; i++) guest.send({ type: 'report', text: `${i}` });
  await guest.until(() => guest.of('notice').length === 4);
  assert.equal(new Set(guest.of('notice').map(({ text }) => text)).size, 2);
});

test('合言葉が違うか、設定していなければ、管理画面を使えない', async () => {
  const { to } = await open();
  assert.equal((await admit(to, 'wrong')).of('refused').length, 1);
  assert.match((await admit(await listen({}), 'any')).of('refused')[0]!.reason, /ADMIN_PASSWORD/);
  const guest = await join('r', 'n', 's', { to });
  guest.send({ type: 'closeRoom', room: 'r' });
  await once(guest.socket, 'close', { signal: AbortSignal.timeout(5000) });
  assert.equal((await join('r', 'n', 's', { to })).of('welcome').length, 1);
});
