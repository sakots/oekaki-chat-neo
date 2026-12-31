import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Timeline } from '../src/client/timeline.ts';
import type { Op, StrokeOp } from '../src/shared/op.ts';
import { Picture } from '../src/shared/picture.ts';
import { createRandom, randomOp } from './random-ops.ts';

function assertSame(timeline: Timeline, expected: Picture): void {
  assert.deepEqual(timeline.state, expected.state);
  for (const { id } of expected.state.layers) {
    const shown = timeline.pixels(id) ?? new Picture().pixelsOf(id);
    assert.ok(Buffer.from(shown.buffer).equals(Buffer.from(expected.pixelsOf(id).buffer)), `レイヤー ${id} が違う`);
  }
}

const pictureOf = (ops: readonly Op[]) => {
  const picture = new Picture();
  for (const op of ops) picture.apply(op);
  return picture;
};

/** 線の一部を、途中の線として描く */
function drawLive(timeline: Timeline, { type: _type, id, points, ...style }: StrokeOp, from: number, to: number): void {
  if (from === 0) timeline.begin(id, style);
  timeline.extend(id, points.slice(from * 2, to * 2));
}

test('途中の線が重なっていても、確定した順に描いた絵と一致する', () => {
  for (let seed = 1; seed <= 4; seed++) {
    const random = createRandom(seed);
    const timeline = new Timeline(() => {});
    const confirmed: Op[] = [];
    const lives: { op: StrokeOp; sent: number }[] = [];
    for (let i = 0; i < 60; i++) {
      const op = randomOp(random, `t-${i}`);
      if (op.type === 'stroke') lives.push({ op, sent: 0 });
      else confirmed.push(op), timeline.commit(op);
      for (const live of lives) {
        const next = Math.min(live.op.points.length / 2, live.sent + 1 + random(3));
        if (next > live.sent) drawLive(timeline, live.op, live.sent, next);
        live.sent = next;
      }
      if (lives.length > random(4)) {
        const [{ op: done, sent }] = lives.splice(random(lives.length), 1) as [(typeof lives)[number]];
        if (sent < done.points.length / 2 && random(3) > 0) drawLive(timeline, done, sent, done.points.length / 2);
        confirmed.push(done);
        timeline.commit(done);
      }
    }
    for (const { op } of lives) timeline.cancel(op.id);
    assertSame(timeline, pictureOf(confirmed));
  }
});

test('途中の線は、確定する前から表示する', () => {
  const timeline = new Timeline(() => {});
  const op: StrokeOp = {
    type: 'stroke', id: 'a', layer: '0', tool: 0, draw: 0, color: '#ff0000', alpha: 255, size: 4, mask: null, texture: 0, points: [50, 50, 90, 50],
  };
  drawLive(timeline, op, 0, 2);
  assertSame(timeline, pictureOf([op]));
  timeline.cancel('a');
  assertSame(timeline, pictureOf([]));
});
