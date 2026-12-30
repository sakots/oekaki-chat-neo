import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OpLog } from '../src/client/op-log.ts';
import type { DrawOp } from '../src/shared/protocol.ts';

const op = (id: string): DrawOp => ({ id, tool: 'pen', color: '#000000', size: 1, points: [0, 0] });
const pendingIds = (log: OpLog) => log.pending.map(({ id }) => id);

test('確定した自分の操作は仮表示から外れる', () => {
  const log = new OpLog();
  log.add(op('a'));
  log.add(op('b'));
  assert.equal(log.confirm({ ...op('other'), seq: 1 }), true);
  assert.equal(log.confirm({ ...op('a'), seq: 2 }), true);
  assert.deepEqual(pendingIds(log), ['b']);
});

test('連番が飛んだら受け付けない', () => {
  const log = new OpLog();
  log.reset([{ ...op('x'), seq: 1 }]);
  assert.equal(log.confirm({ ...op('z'), seq: 3 }), false);
  assert.equal(log.confirm({ ...op('y'), seq: 2 }), true);
});

test('再接続では履歴にない操作だけが送り直しの対象に残る', () => {
  const log = new OpLog();
  log.add(op('a'));
  log.add(op('b'));
  log.reset([{ ...op('a'), seq: 1 }]);
  assert.deepEqual(pendingIds(log), ['b']);
});

test('断られた操作は仮表示から消える', () => {
  const log = new OpLog();
  log.add(op('a'));
  log.add(op('b'));
  log.reject('a');
  assert.deepEqual(pendingIds(log), ['b']);
});
