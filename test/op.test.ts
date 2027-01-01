import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_POINTS, parseOp } from '../src/shared/op.ts';
import { createRandom, randomOp } from './random-ops.ts';

const stroke = {
  type: 'stroke', id: 'a-1', layer: '0', tool: 0, draw: 0, color: '#112233', alpha: 255, size: 4, mask: null, texture: 0, points: [1, 2, 3, 4],
};

test('正しい操作は、決めた項目だけを受け取る', () => {
  assert.deepEqual(parseOp({ ...stroke, extra: 1 }), stroke);
  const random = createRandom(1);
  for (let i = 0; i < 300; i++) {
    const op = randomOp(random, `r-${i}`);
    assert.deepEqual(parseOp(JSON.parse(JSON.stringify(op))), op);
  }
});

test('線の範囲外の値を断る', () => {
  const invalid = [
    { id: 'a b' }, { layer: '' }, { tool: 9 }, { tool: 99 }, { tool: '0' }, { draw: 3 }, { color: 'red' }, { alpha: 256 },
    { size: 23 }, { size: 1.5 }, { mask: { color: '#000000' } }, { mask: undefined }, { texture: 99 },
    { points: [] }, { points: [1, 2, 3] }, { points: [1.5, 2] }, { points: [1e9, 0] }, { points: [1, null] },
    { points: Array(MAX_POINTS * 2 + 2).fill(1) },
    // 点は少なくても、延べの長さが長すぎる
    { points: Array.from({ length: 100 }, (_, i) => (i % 4 === 0 ? 1200 : 0)) .concat(Array.from({ length: 200 }, (_, i) => (i % 4 === 0 ? 1200 : 0))) },
  ];
  for (const change of invalid) assert.equal(parseOp({ ...stroke, ...change }), null, JSON.stringify(change).slice(0, 60));
});

test('線以外の範囲外の値を断る', () => {
  const rect = { left: 0, top: 0, right: 10, bottom: 10 };
  const text = { type: 'text', id: 'a', layer: '0', color: '#000000', alpha: 255, mask: null, texture: 0, rect, runs: [0, 100] };
  assert.ok(parseOp(text));
  const invalid = [
    null, [], { type: 'unknown', id: 'a', layer: '0' }, { type: 'clear' },
    { ...stroke, type: 'shape', draw: 4, rect: { ...rect, right: 1921 } },
    { ...stroke, type: 'shape', draw: 4, rect: { ...rect, left: 10 } },
    { ...stroke, type: 'shape', draw: 4, tool: 1, rect },
    { ...text, runs: [1, 100] }, { ...text, runs: [-1, 5] },
    { type: 'flood', id: 'a', layer: '0', tool: 0, color: '#000000', alpha: 255, texture: 0, x: 1920, y: 0 },
    { type: 'move', id: 'a', layer: '0', target: '0' }, { type: 'undo', id: 'a' }, { type: 'redo', id: 'a', target: '' },
    { type: 'property', id: 'a', layer: '0', name: 'n'.repeat(41), mode: 'normal' },
    { type: 'property', id: 'a', layer: '0', name: 'n', mode: 'screen' },
  ];
  for (const op of invalid) assert.equal(parseOp(op), null, JSON.stringify(op));
});
