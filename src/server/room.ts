import { deflateSync } from 'node:zlib';
import { MAX_LAYERS } from '../shared/op.ts';
import type { Op } from '../shared/op.ts';
import { Picture } from '../shared/picture.ts';
import type { BakedPicture, ChatMessage } from '../shared/protocol.ts';

/** 焼き込まずに持つ操作の数 */
export const WINDOW = 400;
const MAX_CHATS = 200;
/** 再送を見分けるために覚えておく、受理したIDの数 */
const MAX_KNOWN_IDS = 5000;

export type Send = (data: string) => void;

export class Room {
  readonly #members = new Set<Send>();
  /** 直近の操作。配信と入室時の履歴で同じJSON文字列を使い回す */
  readonly #entries: { op: Op; json: string }[] = [];
  readonly #layers = new Set(new Picture().state.layers.map(({ id }) => id));
  readonly #knownIds = new Set<string>();
  readonly #chats: ChatMessage[] = [];
  #seq = 0;
  /** 古い操作を焼き込んだ絵と、それを送る形にしたもの */
  #picture: Picture | undefined;
  #baked: BakedPicture | null = null;

  get memberCount(): number {
    return this.#members.size;
  }

  get isDisposable(): boolean {
    return this.#members.size === 0 && this.#seq === 0 && this.#chats.length === 0;
  }

  /** 履歴を送ってから配信先に加える。途中で待たないので、間の操作や発言は抜けも重なりもしない */
  join(member: Send): void {
    if (this.#picture) this.#baked ??= bake(this.#picture);
    const ops = this.#entries.map(({ json }) => json).join();
    const [baked, chats] = [this.#baked, this.#chats].map((value) => JSON.stringify(value));
    member(`{"type":"welcome","seq":${this.#seq},"baked":${baked},"ops":[${ops}],"chats":${chats}}`);
    this.#members.add(member);
  }

  leave(member: Send): void {
    this.#members.delete(member);
  }

  /** 操作を受理して全員に送る。受理しなければ理由を返す。再送された操作なら理由は空 */
  submit(op: Op): string | undefined {
    if (this.#knownIds.has(op.id)) return '';
    if (op.type === 'add') {
      if (this.#layers.size >= MAX_LAYERS) return `レイヤーは${MAX_LAYERS}枚までです。`;
      this.#layers.add(op.id);
    } else if (op.type === 'remove' && this.#layers.has(op.layer)) {
      if (this.#layers.size === 1) return '最後のレイヤーは削除できません。';
      this.#layers.delete(op.layer);
    }
    this.#remember(op.id);
    const json = JSON.stringify(op);
    this.#entries.push({ op, json });
    if (this.#entries.length > WINDOW) this.#bakeOldest();
    this.broadcast(`{"type":"op","seq":${++this.#seq},"op":${json}}`);
    return undefined;
  }

  /** 再送された発言は無視する */
  chat(chat: ChatMessage): void {
    if (this.#chats.some(({ id }) => id === chat.id)) return;
    this.#chats.push(chat);
    if (this.#chats.length > MAX_CHATS) this.#chats.shift();
    this.broadcast(JSON.stringify({ type: 'chat', chat }));
  }

  broadcast(data: string, except?: Send): void {
    for (const send of this.#members) if (send !== except) send(data);
  }

  #remember(id: string): void {
    this.#knownIds.add(id);
    if (this.#knownIds.size <= MAX_KNOWN_IDS) return;
    const [oldest] = this.#knownIds;
    this.#knownIds.delete(oldest!);
  }

  #bakeOldest(): void {
    const { op } = this.#entries.shift()!;
    this.#picture ??= new Picture();
    this.#picture.apply(op);
    if (op.type === 'remove') this.#picture.forget(op.layer);
    this.#baked = null;
  }
}

function bake(picture: Picture): BakedPicture {
  const layers = picture.state.layers.map(({ id }) => id).filter((id) => picture.existing(id));
  const pixels = Buffer.concat(layers.map((id) => new Uint8Array(picture.pixelsOf(id).buffer)));
  return { state: picture.state, layers, pixels: deflateSync(pixels, { level: 1 }).toString('base64') };
}
