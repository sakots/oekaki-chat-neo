import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Stroke } from '../src/client/stroke.ts';
import { MAX_POINTS } from '../src/shared/protocol.ts';

function record() {
  const sent: number[][] = [];
  return { sent, stroke: new Stroke((points) => sent.push(points)) };
}

test('動かさずに離すと点を1つだけ送る', () => {
  const { sent, stroke } = record();
  stroke.add(5, 6);
  stroke.flush();
  stroke.add(5, 6);
  stroke.flush();
  assert.deepEqual(sent, [[5, 6]]);
});

test('区切った線は前の最後の点から続く', () => {
  const { sent, stroke } = record();
  stroke.add(0, 0);
  stroke.add(1, 1);
  stroke.flush();
  stroke.add(2, 2);
  stroke.flush();
  assert.deepEqual(sent, [[0, 0, 1, 1], [1, 1, 2, 2]]);
});

test('点が多い線は上限ごとに区切る', () => {
  const { sent, stroke } = record();
  for (let i = 0; i <= MAX_POINTS; i++) stroke.add(i, 0);
  stroke.flush();
  assert.deepEqual(sent.map((points) => points.length), [MAX_POINTS * 2, 4]);
  assert.deepEqual(sent[1], [MAX_POINTS - 1, 0, MAX_POINTS, 0]);
});
