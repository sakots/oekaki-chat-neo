import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as pathOf } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { bake, unpack } from '../src/server/bake.ts';
import type { Bake } from '../src/server/baker.ts';
import { BATCH, MAX_WAITING, Room } from '../src/server/room.ts';
import type { Op } from '../src/shared/op.ts';
import { WINDOW } from '../src/shared/protocol.ts';
import { Client, join, op, start } from './client.ts';

const adminPassword = 'correct horse battery';
const from = (address: string) => ({ 'x-test-address': address });
const bakeNow: Bake = async (baked, ops) => bake(baked, ops);

async function folder(t: TestContext): Promise<string> {
  const dataDir = await mkdtemp(pathOf(tmpdir(), 'store-'));
  t.after(() => rm(dataDir, { recursive: true }));
  return dataDir;
}

test('再起動の後も、絵・会話・設定が残り、自分の前の操作だけを取り消せて、送り直した操作は重複しない', async (t) => {
  const dataDir = await folder(t);
  const first = await start({ dataDir });
  // ファイル名で大文字と小文字を区別しない環境でも、別の部屋として残す
  const a = await join('Room', 'あ', 'a', { to: first.port, title: '金曜の会', listed: false });
  const b = await join('Room', 'い', 'b', { to: first.port });
  const other = await join('room', 'う', 'c', { to: first.port });
  a.draw('a-1');
  a.draw('a-2');
  a.send({ type: 'op', op: { type: 'undo', id: 'u-1', target: 'a-2' } });
  a.send({ type: 'op', op: { type: 'add', id: 'layer' } });
  a.send({ type: 'chat', id: 'c-1', text: 'こんにちは' });
  await b.until(() => b.ops().length === 4 && b.chats().length === 1);
  b.draw('b-1');
  other.draw('o-1');
  await a.until(() => a.ops().length === 5);
  await other.until(() => other.ops().length === 1);
  await first.stop();

  const second = await start({ dataDir });
  const again = await join('Room', 'い', 'b', { to: second.port });
  const welcome = again.of('welcome')[0]!;
  assert.deepEqual([welcome.title, welcome.listed, welcome.seq, welcome.you], ['金曜の会', false, 5, 1]);
  assert.deepEqual(welcome.entries.map(({ op, active, mine }) => [op.id, active, mine]),
    [['a-1', true, false], ['a-2', false, false], ['layer', true, false], ['b-1', true, true]]);
  assert.deepEqual(welcome.chats, a.chats());
  assert.deepEqual(welcome.members.map(({ name }) => name), ['い']);

  again.draw('b-1');
  again.send({ type: 'op', op: { type: 'undo', id: 'u-2', target: 'a-1' } });
  again.send({ type: 'op', op: { type: 'undo', id: 'u-3', target: 'b-1' } });
  again.send({ type: 'op', op: { type: 'property', id: 'n-1', layer: 'layer', name: '線画', mode: 'normal' } });
  await again.until(() => again.of('op').length === 2);
  assert.deepEqual(again.of('op').map(({ seq, op }) => [seq, op.id]), [[6, 'u-3'], [7, 'n-1']]);
  assert.deepEqual((await join('room', 'う', 'c', { to: second.port })).ops().map(({ id }) => id), ['o-1']);
});

test('焼き込んだ絵と、焼き込みを待つ操作を引き継ぎ、待ちが上限に達していても続けられる', async () => {
  const ops: Op[] = Array.from({ length: WINDOW + MAX_WAITING }, (_, i) => op(`${i}`, { points: [i % 1280, 0, i % 1280, 100], color: '#cc2222' }));
  // 1回目だけ焼き込みが終わり、2回目の途中で止まる
  let baking = 0;
  const room = new Room((baked, batch) => baking++ === 0 ? bakeNow(baked, batch) : new Promise(() => {}));
  room.join({ session: 's', name: 'n', address: 'a', admin: false }, () => {});
  for (const one of ops) assert.equal(room.submit(one, 0), undefined);
  await new Promise(setImmediate);
  const rest = Array.from({ length: BATCH }, (_, i) => op(`rest-${i}`));
  for (const one of rest) assert.equal(room.submit(one, 0), undefined);
  assert.ok(room.submit(op('over'), 0));

  const restored = Room.restore(bakeNow, JSON.parse(room.record('r')));
  await new Promise(setImmediate);
  assert.equal(restored.submit(op('next'), 0), undefined);
  let welcome = '';
  restored.join({ session: 's', name: 'n', address: 'a', admin: false }, (data) => (welcome = data));
  const { baked, entries, you } = JSON.parse(welcome);
  assert.equal(you, 0);
  const drawn = [...ops, ...rest, op('next')];
  const old = drawn.slice(0, drawn.length - entries.length);
  assert.ok(old.length > BATCH);
  const expected = unpack(JSON.parse(bake(null, old.map((one) => JSON.stringify(one)))));
  assert.deepEqual(unpack(baked).pixelsOf('0'), expected.pixelsOf('0'));
});

test('入室禁止と通報は残り、運営者が消した部屋は記録ごと消えたままになる', { timeout: 20_000 }, async (t) => {
  const dataDir = await folder(t);
  const first = await start({ dataDir, adminPassword });
  const admin = await join('r', '運営', 'admin', { to: first.port, password: adminPassword });
  const doomed = await join('doomed', '運営', 'admin', { to: first.port, password: adminPassword });
  const troll = await join('r', '荒らし', 'troll', { to: first.port, headers: from('bad') });
  troll.send({ type: 'report', text: '通報の文' });
  await troll.until(() => troll.of('notice').length === 1);
  admin.send({ type: 'ban', by: 1, erase: false });
  await admin.until(() => admin.of('notice').length === 1);
  doomed.draw('d-1');
  await doomed.until(() => doomed.ops().length === 1);
  await first.stop();
  assert.equal((await readdir(pathOf(dataDir, 'rooms'))).length, 2);

  const second = await start({ dataDir, adminPassword });
  assert.equal((await join('r', '別名', 'new', { to: second.port, headers: from('bad') })).of('refused').length, 1);
  const page = new Client({}, second.port);
  await once(page.socket, 'open');
  page.send({ type: 'admin', password: adminPassword });
  page.send({ type: 'closeRoom', room: 'doomed' });
  await page.until(() => page.of('overview').length === 2);
  assert.deepEqual(page.of('overview')[0]!.reports.map(({ text }) => text), ['通報の文']);
  // 終了を待たずに消える
  while ((await readdir(pathOf(dataDir, 'rooms'))).length > 1) await new Promise(setImmediate);
  await second.stop();

  const third = await start({ dataDir, adminPassword });
  assert.deepEqual(await (await fetch(`http://127.0.0.1:${third.port}/rooms`)).json(), [{ id: 'r', title: '', members: 0 }]);
});

test('キャンバスの大きさが違う部屋だけを、記録ごと捨てる', async (t) => {
  const dataDir = await folder(t);
  const first = await start({ dataDir });
  for (const id of ['old', 'new']) {
    const a = await join(id, 'n', 's', { to: first.port });
    a.draw('a-1');
    await a.until(() => a.ops().length === 1);
  }
  await first.stop();
  const path = pathOf(dataDir, 'rooms', `${Buffer.from('old').toString('hex')}.json`);
  const record = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(path, JSON.stringify({ ...record, canvas: undefined }));

  const second = await start({ dataDir });
  assert.equal((await join('old', 'n', 's', { to: second.port })).ops().length, 0);
  assert.equal((await join('new', 'n', 's', { to: second.port })).ops().length, 1);
  await second.stop();
  const third = await start({ dataDir });
  assert.equal((await join('new', 'n', 's', { to: third.port })).ops().length, 1);
});

test('書きかけの記録は無視し、読めない記録があれば場所を示して起動しない', async (t) => {
  const dataDir = await folder(t);
  const first = await start({ dataDir });
  const a = await join('r', 'n', 's', { to: first.port });
  a.draw('a-1');
  await a.until(() => a.ops().length === 1);
  await first.stop();
  const [name] = await readdir(pathOf(dataDir, 'rooms'));
  const path = pathOf(dataDir, 'rooms', name!);

  await writeFile(`${path}.tmp`, '{"id":');
  const second = await start({ dataDir });
  assert.equal((await join('r', 'n', 's', { to: second.port })).ops().length, 1);
  await second.stop();

  await writeFile(path, '{"id":');
  await assert.rejects(start({ dataDir }), (error: Error) => error.message.includes(path));
});

test('終了のシグナルを受けたら、保存してから終わる', { timeout: 20_000 }, async (t) => {
  const dataDir = await folder(t);
  const run = async () => {
    const server = spawn(process.execPath, ['src/server/main.ts'], { env: { PATH: process.env.PATH, PORT: '0', DATA_DIR: dataDir } });
    t.after(() => server.kill('SIGKILL'));
    const [text] = await once(server.stdout.setEncoding('utf8'), 'data');
    return { server, to: Number(/:(\d+)\//.exec(text)![1]) };
  };
  const first = await run();
  const a = await join('r', 'n', 's', { to: first.to });
  a.draw('a-1');
  await a.until(() => a.ops().length === 1);
  // pnpm と端末の両方から、続けて届くことがある
  first.server.kill('SIGINT');
  first.server.kill('SIGTERM');
  assert.deepEqual(await once(first.server, 'exit'), [0, null]);

  const second = await run();
  assert.deepEqual((await join('r', 'n', 's', { to: second.to })).ops().map(({ id }) => id), ['a-1']);
});
