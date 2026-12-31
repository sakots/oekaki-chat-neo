import assert from 'node:assert/strict';
import { test } from 'node:test';
import { History, UNDO_LIMIT } from '../src/client/history.ts';

test('新しい順に取り消し、取り消した順にやり直す', () => {
  const history = new History();
  history.push('a');
  history.push('b');
  assert.deepEqual([history.undo(), history.undo(), history.undo()], ['b', 'a', undefined]);
  assert.deepEqual([history.redo(), history.redo(), history.redo()], ['a', 'b', undefined]);
});

test('取り消した後に描くと、やり直せる操作を捨てる', () => {
  const history = new History();
  history.push('a');
  history.push('b');
  history.undo();
  history.push('c');
  assert.equal(history.redo(), undefined);
  assert.deepEqual([history.undo(), history.undo()], ['c', 'a']);
});

test('上限を超えた古い操作は取り消せない', () => {
  const history = new History();
  for (let i = 0; i <= UNDO_LIMIT; i++) history.push(`${i}`);
  let last: string | undefined;
  for (let id = history.undo(); id !== undefined; id = history.undo()) last = id;
  assert.equal(last, '1');
});

test('なくなった操作を外しても、取り消しの位置を保つ', () => {
  const history = new History();
  for (const id of ['a', 'b', 'c', 'd']) history.push(id);
  history.undo();
  history.retain((id) => id !== 'a' && id !== 'd');
  assert.equal(history.redo(), undefined);
  assert.deepEqual([history.undo(), history.undo()], ['c', 'b']);
});
