import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OpLog } from '../src/client/op-log.ts';
import type { Op } from '../src/shared/op.ts';

const op = (id: string): Op => ({ type: 'clear', id });
const pendingIds = (log: OpLog) => log.pending.map(({ id }) => id);

test('確定した自分の操作は待ちから外れる', () => {
  const log = new OpLog();
  log.add(op('a'));
  log.add(op('b'));
  assert.equal(log.confirm(1, 'other'), true);
  assert.equal(log.confirm(2, 'a'), true);
  assert.deepEqual(pendingIds(log), ['b']);
});

test('連番が飛んだら受け付けない', () => {
  const log = new OpLog();
  log.reset(1, [op('x')]);
  assert.equal(log.confirm(3, 'z'), false);
  assert.equal(log.confirm(2, 'y'), true);
});

test('再接続では履歴にない操作だけが送り直しの対象に残る', () => {
  const log = new OpLog();
  log.add(op('a'));
  log.add(op('b'));
  log.reset(1, [op('a')]);
  assert.deepEqual(pendingIds(log), ['b']);
});
