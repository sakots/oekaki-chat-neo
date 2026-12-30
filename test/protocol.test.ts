import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_POINTS, parseClientMessage } from '../src/shared/protocol.ts';

const op = { id: 'a-1', tool: 'pen', color: '#112233', size: 4, points: [1, 2, 3.5, 4] };
const parse = (value: unknown) => parseClientMessage(JSON.stringify(value));
const draw = (change: object) => parse({ type: 'draw', op: { ...op, ...change } });

test('入室要求の表示名は前後の空白を除いて受け取る', () => {
  assert.deepEqual(parse({ type: 'join', room: 'room_1-A', name: ' さこつ ' }), {
    type: 'join',
    room: 'room_1-A',
    name: 'さこつ',
  });
  assert.ok(parse({ type: 'join', room: 'r', name: '🎨'.repeat(20) }));
});

test('不正な入室要求を断る', () => {
  for (const name of ['', ' \u3000 ', 'あ'.repeat(21), 1]) {
    assert.equal(parse({ type: 'join', room: 'r', name }), null);
  }
  for (const room of ['', '../a', 'あ', 'a'.repeat(65), null]) {
    assert.equal(parse({ type: 'join', room, name: 'n' }), null);
  }
});

test('描画操作は決めた項目だけを受け取る', () => {
  assert.deepEqual(draw({ extra: 'x' }), { type: 'draw', op });
});

test('範囲外の描画操作を断る', () => {
  const invalid = [
    { id: '' },
    { id: 'a'.repeat(41) },
    { tool: 'fill' },
    { color: 'red' },
    { size: 0 },
    { size: 65 },
    { size: 1.5 },
    { points: [] },
    { points: [1, 2, 3] },
    { points: [1, null] },
    { points: [1e9, 0] },
    { points: Array(MAX_POINTS * 2 + 2).fill(1) },
  ];
  for (const change of invalid) assert.equal(draw(change), null, JSON.stringify(change).slice(0, 60));
});

test('発言は1〜500文字を受け取る', () => {
  const chat = (text: unknown) => parse({ type: 'chat', id: 'a-1', text });
  assert.deepEqual(chat(' <b>やあ</b> '), { type: 'chat', id: 'a-1', text: '<b>やあ</b>' });
  assert.ok(chat('🎨'.repeat(500)));
  for (const text of ['', '  ', 'あ'.repeat(501), 1]) assert.equal(chat(text), null);
});

test('JSONでないデータや知らない種類を断る', () => {
  for (const raw of ['{', 'null', '1', '[]', '{"type":"unknown"}', '{"type":"draw"}']) {
    assert.equal(parseClientMessage(raw), null, raw);
  }
});
