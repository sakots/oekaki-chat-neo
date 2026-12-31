import assert from 'node:assert/strict';
import { test } from 'node:test';
import { footprintOf, tileRect, TILE_COUNT } from '../src/shared/footprint.ts';
import { CANVAS_WIDTH } from '../src/shared/op.ts';
import type { PictureOp } from '../src/shared/op.ts';
import { Picture } from '../src/shared/picture.ts';
import { createRandom, randomOp } from './random-ops.ts';

const pixel = (picture: Picture, layer: string, x: number, y: number) => {
  const index = (y * CANVAS_WIDTH + x) * 4;
  return [...picture.pixelsOf(layer).subarray(index, index + 4)];
};
const line = { type: 'stroke', layer: '0', tool: 0, draw: 0, color: '#ff0000', alpha: 255, size: 4, mask: null, texture: 0 } as const;
const BLANK = [255, 255, 255, 0];
const RED = [255, 0, 0, 255];

test('消しゴムは選んだレイヤーだけを透明にする', () => {
  const picture = new Picture();
  picture.apply({ ...line, id: '1', points: [50, 50, 100, 50] });
  picture.apply({ ...line, id: '2', layer: '1', points: [50, 50, 100, 50] });
  picture.apply({ ...line, id: '3', tool: 15, points: [50, 50, 100, 50] });
  assert.deepEqual(pixel(picture, '0', 70, 50), BLANK);
  assert.deepEqual(pixel(picture, '1', 70, 50), RED);
});

test('図形・塗潰し・置き換え・文字を描く', () => {
  const picture = new Picture();
  const rect = { left: 10, top: 10, right: 30, bottom: 30 };
  picture.apply({ ...line, type: 'shape', id: '1', draw: 5, size: 0, rect });
  assert.deepEqual([pixel(picture, '0', 10, 20), pixel(picture, '0', 20, 20)], [RED, BLANK]);
  picture.apply({ type: 'flood', id: '2', layer: '0', tool: 0, color: '#0000ff', alpha: 255, texture: 0, x: 20, y: 20 });
  assert.deepEqual([pixel(picture, '0', 20, 20), pixel(picture, '0', 40, 20)], [[0, 0, 255, 255], BLANK]);
  picture.apply({ type: 'replace', id: '3', layer: '0', color: '#00ff00', alpha: 100, texture: 0, x: 20, y: 20 });
  assert.deepEqual(pixel(picture, '0', 20, 20), [0, 255, 0, 100]);
  picture.apply({ type: 'text', id: '4', layer: '1', color: '#ff0000', alpha: 255, mask: null, texture: 0, rect, runs: [21, 2] });
  assert.deepEqual([pixel(picture, '1', 10, 11), pixel(picture, '1', 11, 11), pixel(picture, '1', 13, 11)], [BLANK, RED, BLANK]);
});

test('反転・回転・コピーで画素を移す', () => {
  const picture = new Picture();
  const dot = (id: string): PictureOp => ({ ...line, id, size: 0, points: [10, 20] });
  const rect = { left: 10, top: 20, right: 20, bottom: 24 };
  picture.apply(dot('1'));
  picture.apply({ type: 'transform', id: '2', layer: '0', tool: 12, rect });
  assert.deepEqual([pixel(picture, '0', 10, 20), pixel(picture, '0', 19, 20)], [BLANK, RED]);
  picture.apply({ type: 'transform', id: '3', layer: '0', tool: 13, rect });
  assert.deepEqual(pixel(picture, '0', 19, 23), RED);
  picture.apply({ type: 'transform', id: '4', layer: '0', tool: 14, rect });
  assert.deepEqual([pixel(picture, '0', 19, 23), pixel(picture, '0', 10, 29)], [BLANK, RED]);
  picture.apply({ type: 'copy', id: '5', layer: '0', target: '1', rect: { left: 10, top: 29, right: 12, bottom: 31 }, x: -1, y: 0 });
  picture.apply({ type: 'copy', id: '6', layer: '0', target: '1', rect: { left: 10, top: 29, right: 12, bottom: 31 }, x: 0, y: 5 });
  assert.deepEqual([pixel(picture, '1', 0, 0), pixel(picture, '1', 0, 5)], [BLANK, RED]);
});

test('レイヤーを足し、移し、結合し、消す', () => {
  const picture = new Picture();
  picture.apply({ type: 'add', id: 'new' });
  assert.deepEqual(picture.state.layers.map(({ name }) => name), ['レイヤー0', 'レイヤー1', 'レイヤー2']);
  picture.apply({ type: 'move', id: '1', layer: 'new', target: '0' });
  assert.deepEqual(picture.state.layers.map(({ id }) => id), ['new', '0', '1']);

  picture.apply({ ...line, id: '2', layer: 'new', points: [50, 50] });
  picture.apply({ type: 'alpha', id: '3', layer: '1', alpha: 0 });
  picture.apply({ type: 'mergeVisible', id: '4', layer: '0' });
  assert.deepEqual([pixel(picture, 'new', 50, 50), pixel(picture, '0', 50, 50)], [BLANK, RED]);
  assert.equal(picture.state.layers[2]!.alpha, 0);

  picture.apply({ type: 'remove', id: '5', layer: 'new' });
  // 消えたレイヤーへの操作は何もしない
  picture.apply({ ...line, id: '6', layer: 'new', points: [50, 50] });
  picture.apply({ type: 'remove', id: '7', layer: '0' });
  picture.apply({ type: 'remove', id: '8', layer: '1' });
  assert.deepEqual(picture.state.layers.map(({ id }) => id), ['1']);
});

test('操作が変える画素と構成は、操作から求めた範囲に収まる', () => {
  const random = createRandom(7);
  const picture = new Picture();
  for (let i = 0; i < 150; i++) {
    const op = randomOp(random, `f-${i}`);
    const { layer, tiles, state } = footprintOf(op);
    const before = ['0', '1'].map((id) => picture.pixelsOf(id).slice());
    const stateBefore = picture.state;
    picture.apply(op);
    assert.ok(state || picture.state === stateBefore, op.type);
    ['0', '1'].forEach((id, index) => {
      const old = new Uint32Array(before[index]!.buffer);
      const now = new Uint32Array(picture.pixelsOf(id).buffer);
      for (let tile = 0; tile < TILE_COUNT; tile++) {
        if (tiles[tile] === 1 && (layer === null || layer === id)) continue;
        const { left, top, right, bottom } = tileRect(tile);
        for (let y = top; y < bottom; y++) {
          for (let p = y * CANVAS_WIDTH + left; p < y * CANVAS_WIDTH + right; p++) {
            if (old[p] !== now[p]) assert.fail(`${JSON.stringify(op)} が範囲の外を変えた`);
          }
        }
      }
    });
  }
});
