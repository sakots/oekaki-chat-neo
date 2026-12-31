import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_LIVE_POINTS, parseClientMessage } from '../src/shared/protocol.ts';

const parse = (value: unknown) => parseClientMessage(JSON.stringify(value));

test('入室要求の表示名は前後の空白を除いて受け取る', () => {
  assert.deepEqual(parse({ type: 'join', room: 'room_1-A', name: ' さこつ ', session: 's-1', password: 'p', title: ' お絵かき ', listed: true }), {
    type: 'join',
    room: 'room_1-A',
    name: 'さこつ',
    session: 's-1',
    password: 'p',
    title: 'お絵かき',
    listed: true,
  });
  assert.ok(parse({ type: 'join', room: 'r', name: '🎨'.repeat(20), session: 's', password: '', title: '', listed: true }));
});

test('不正な入室要求を断る', () => {
  for (const name of ['', ' \u3000 ', 'あ'.repeat(21), 1]) {
    assert.equal(parse({ type: 'join', room: 'r', name, session: 's', password: '', title: '', listed: true }), null);
  }
  for (const room of ['', '../a', 'あ', 'a'.repeat(65), null]) {
    assert.equal(parse({ type: 'join', room, name: 'n', session: 's', password: '', title: '', listed: true }), null);
  }
});

test('合言葉や部屋の設定のない入室要求を断る', () => {
  assert.equal(parse({ type: 'join', room: 'r', name: 'n', session: 's', password: '', title: '' }), null);
  assert.equal(parse({ type: 'join', room: 'r', name: 'n', password: '', title: '', listed: true }), null);
  assert.equal(parse({ type: 'join', room: 'r', name: 'n', session: 's', title: '', listed: true }), null);
  assert.equal(parse({ type: 'join', room: 'r', name: 'n', session: 's', password: 'a'.repeat(101), title: '', listed: true }), null);
});

test('部屋の名前は、空か、30文字までを受け取る', () => {
  const join = (title: unknown) => parse({ type: 'join', room: 'r', name: 'n', session: 's', password: '', title, listed: true });
  for (const title of ['', '🎨'.repeat(30)]) assert.ok(join(title));
  for (const title of ['あ'.repeat(31), 1, undefined]) assert.equal(join(title), null);
});

test('途中の線は、描き方と点を検証する', () => {
  const style = { layer: '0', tool: 0, draw: 0, color: '#112233', alpha: 255, size: 4, mask: null, texture: 0 };
  assert.deepEqual(parse({ type: 'live', id: 'a', style, points: [1, 2] }), { type: 'live', id: 'a', style, points: [1, 2] });
  assert.deepEqual(parse({ type: 'live', id: 'a', points: [1, 2] }), { type: 'live', id: 'a', points: [1, 2] });
  assert.equal(parse({ type: 'live', id: 'a', style: { ...style, size: 99 }, points: [1, 2] }), null);
  assert.equal(parse({ type: 'live', id: 'a', points: Array(MAX_LIVE_POINTS * 2 + 2).fill(1) }), null);
});

test('発言は1〜500文字を受け取る', () => {
  const chat = (text: unknown) => parse({ type: 'chat', id: 'a-1', text });
  assert.deepEqual(chat(' <b>やあ</b> '), { type: 'chat', id: 'a-1', text: '<b>やあ</b>' });
  assert.ok(chat('🎨'.repeat(500)));
  for (const text of ['', '  ', 'あ'.repeat(501), 1]) assert.equal(chat(text), null);
});

test('JSONでないデータや知らない種類を断る', () => {
  for (const raw of ['{', 'null', '1', '[]', '{"type":"unknown"}', '{"type":"op"}']) {
    assert.equal(parseClientMessage(raw), null, raw);
  }
});
