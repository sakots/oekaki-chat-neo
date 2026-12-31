import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Timeline } from '../src/client/timeline.ts';
import type { PictureOp, StrokeOp } from '../src/shared/op.ts';
import { Picture } from '../src/shared/picture.ts';
import { createRandom, randomOp } from './random-ops.ts';

function assertSame(timeline: Timeline, expected: Picture): void {
  assert.deepEqual(timeline.state, expected.state);
  for (const { id } of expected.state.layers) {
    const shown = timeline.pixels(id) ?? new Picture().pixelsOf(id);
    assert.ok(Buffer.from(shown.buffer).equals(Buffer.from(expected.pixelsOf(id).buffer)), `レイヤー ${id} が違う`);
  }
}

const pictureOf = (ops: readonly PictureOp[]) => {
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
  for (let seed = 1; seed <= 3; seed++) {
    const random = createRandom(seed);
    const timeline = new Timeline(() => {});
    const confirmed: PictureOp[] = [];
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

test('取り消しとやり直しは、有効な操作だけを元の順に描いた絵と一致する', () => {
  for (let seed = 1; seed <= 2; seed++) {
    const random = createRandom(seed + 100);
    const timeline = new Timeline(() => {});
    const entries: { op: PictureOp; active: boolean }[] = [];
    const expected = () => pictureOf(entries.filter(({ active }) => active).map(({ op }) => op));
    for (let i = 0; i < 40; i++) {
      const op = randomOp(random, `u-${i}`);
      entries.push({ op, active: true });
      timeline.commit(op);
      for (let n = random(3); n > 0; n--) {
        const entry = entries[random(entries.length)]!;
        entry.active = !entry.active;
        assert.equal(timeline.setActive(entry.op.id, entry.active), true);
      }
      if (i % 20 === 19) assertSame(timeline, expected());
    }
    assertSame(timeline, expected());
  }
});

test('線を引いている間に取り消しが届いても一致する', () => {
  const timeline = new Timeline(() => {});
  const stroke = (id: string, change: Partial<StrokeOp> = {}): StrokeOp => ({
    type: 'stroke', id, layer: '0', tool: 1, draw: 0, color: '#ff0000', alpha: 200, size: 10, mask: null, texture: 0,
    points: [50, 50, 90, 60, 130, 50], ...change,
  });
  const [a, b] = [stroke('a', { tool: 0 }), stroke('b', { color: '#0000ff' })];
  timeline.commit(a);
  drawLive(timeline, b, 0, 2);
  timeline.setActive('a', false);
  drawLive(timeline, b, 2, 3);
  timeline.commit(b);
  assertSame(timeline, pictureOf([b]));
});

test('絵もレイヤーも変えない操作を見分ける', () => {
  const timeline = new Timeline(() => {});
  assert.equal(timeline.commit({ type: 'clear', id: '1' }), false);
  assert.equal(timeline.commit({ type: 'alpha', id: '2', layer: '0', alpha: 0 }), true);
  assert.equal(timeline.commit({ type: 'alpha', id: '3', layer: '0', alpha: 0 }), false);
  assert.equal(timeline.commit({ type: 'replace', id: '4', layer: '0', color: '#ff0000', alpha: 255, texture: 0, x: 0, y: 0 }), true);
});
