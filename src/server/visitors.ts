import type { IncomingMessage } from 'node:http';
import { isIPv6 } from 'node:net';
import type { BanInfo } from '../shared/protocol.ts';
import { RateLimit } from './rate-limit.ts';

/** 追い出した人のIPからの入室を断る時間（ミリ秒） */
const BAN_DURATION = 24 * 60 * 60 * 1000;

/** 1つの接続元。接続を切ってつなぎ直しても、制限を引き継ぐ */
export class Visitor {
  readonly address: string;
  connections = 0;
  readonly joins = new RateLimit(0.5, 20);
  /** 描画の計算時間（ミリ秒） */
  readonly work = new RateLimit(500, 10_000);
  /** 通報。1分に1つずつ回復する */
  readonly reports = new RateLimit(1 / 60, 3);
  /** 部屋の作成。10分に1つずつ回復する */
  readonly creations = new RateLimit(1 / 600, 5);

  constructor(address: string) {
    this.address = address;
  }

  get isForgettable(): boolean {
    return this.connections === 0 && this.joins.isFull && this.work.isFull && this.reports.isFull && this.creations.isFull;
  }
}

/** 接続中か、制限が残っている接続元 */
export class Visitors {
  readonly #visitors = new Map<string, Visitor>();
  readonly #maxConnections: number;
  readonly #maxPerAddress: number;
  /** 入室を断るIP */
  readonly #bans: Map<string, BanInfo>;
  #connections = 0;

  constructor(maxConnections: number, maxPerAddress: number, bans: readonly BanInfo[] = []) {
    this.#maxConnections = maxConnections;
    this.#maxPerAddress = maxPerAddress;
    this.#bans = new Map(bans.map((ban) => [ban.address, ban]));
  }

  /** 接続を1つ数える。上限に達していれば undefined を返す */
  enter(address: string): Visitor | undefined {
    const visitor = this.#visitors.get(address) ?? new Visitor(address);
    if (this.#connections >= this.#maxConnections || visitor.connections >= this.#maxPerAddress) return undefined;
    this.#visitors.set(address, visitor);
    this.#connections++;
    visitor.connections++;
    return visitor;
  }

  leave(visitor: Visitor): void {
    this.#connections--;
    visitor.connections--;
  }

  get bans(): BanInfo[] {
    return [...this.#bans.values()];
  }

  ban(address: string, name: string, room: string): void {
    this.#bans.set(address, { address, name, room, until: Date.now() + BAN_DURATION });
  }

  unban(address: string): void {
    this.#bans.delete(address);
  }

  isBanned(address: string): boolean {
    return (this.#bans.get(address)?.until ?? 0) > Date.now();
  }

  /** 覚えておく必要がなくなった接続元を忘れる */
  sweep(): void {
    for (const [address, visitor] of this.#visitors) if (visitor.isForgettable) this.#visitors.delete(address);
    for (const address of this.#bans.keys()) if (!this.isBanned(address)) this.#bans.delete(address);
  }
}

/** 接続元のIP。`header` はリバースプロキシが付けるヘッダーの名前 */
export function addressOf({ headers, socket }: IncomingMessage, header: string | undefined): string {
  // 前の方の値は利用者が付けられるので、直前のプロキシが加えた最後の値だけを信じる
  const forwarded = header && String(headers[header] ?? '').split(',').at(-1)!.trim();
  const address = (forwarded || socket.remoteAddress || '').replace(/^::ffff:(?=[\d.]+$)/i, '');
  return isIPv6(address) ? networkOf(address) : address;
}

/** IPv6アドレスの上位64ビット。1人が /64 をまるごと使えることが多い */
function networkOf(address: string): string {
  const [head, tail] = address.split('::').map((part) => (part === '' ? [] : part.split(':')));
  const groups = tail ? [...head!, ...Array<string>(Math.max(0, 8 - head!.length - tail.length)).fill('0'), ...tail] : head!;
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':');
}
