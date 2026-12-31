import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Visitors, addressOf } from '../src/server/visitors.ts';

const request = (remoteAddress: string, headers = {}) => ({ headers, socket: { remoteAddress } }) as never;

test('接続元のヘッダーは、設定したときだけ、プロキシが加えた最後の値を使う', () => {
  const spoofed = request('127.0.0.1', { 'x-forwarded-for': '1.1.1.1, 203.0.113.5' });
  assert.equal(addressOf(spoofed, undefined), '127.0.0.1');
  assert.equal(addressOf(spoofed, 'x-forwarded-for'), '203.0.113.5');
  assert.equal(addressOf(request('127.0.0.1'), 'x-forwarded-for'), '127.0.0.1');
});

test('IPv6は /64 ごとに、IPv4を埋め込んだ表記はIPv4としてまとめる', () => {
  const of = (address: string) => addressOf(request(address), undefined);
  assert.equal(of('2001:db8:1:2::1'), of('2001:0db8:1:2:ffff:1:2:3'));
  assert.notEqual(of('2001:db8:1:2::1'), of('2001:db8:1:3::1'));
  assert.notEqual(of('2001:db8::1'), of('2001:db9::1'));
  assert.equal(of('::ffff:192.0.2.1'), '192.0.2.1');
});

test('接続元ごとと全体の接続数を制限し、切断したら空ける', () => {
  const visitors = new Visitors(3, 2);
  const a = visitors.enter('a')!;
  assert.ok(visitors.enter('a'));
  assert.equal(visitors.enter('a'), undefined);
  assert.ok(visitors.enter('b'));
  assert.equal(visitors.enter('c'), undefined);
  visitors.leave(a);
  assert.ok(visitors.enter('c'));
});

test('つなぎ直しても、入室の回数の制限は元に戻らない', () => {
  const visitors = new Visitors(3, 2);
  const first = visitors.enter('a')!;
  while (first.joins.take());
  visitors.leave(first);
  visitors.sweep();
  assert.equal(visitors.enter('a')!.joins.take(), false);
});
