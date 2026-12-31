import { MAX_LAYERS, isUndoable } from '../shared/op.ts';
import type { Op } from '../shared/op.ts';
import { Picture } from '../shared/picture.ts';
import { WINDOW } from '../shared/protocol.ts';
import type { ChatMessage } from '../shared/protocol.ts';
import type { Bake } from './baker.ts';
import { costOf } from './cost.ts';

const MAX_CHATS = 200;
/** まとめて焼き込む操作の数と、計算時間の見積もりの合計（ミリ秒） */
export const BATCH = 100;
const MAX_BATCH_COST = 1000;
/** 焼き込みを待つ操作がこれを超えたら、新しい操作を断る */
export const MAX_WAITING = 1000;
/** 再送を見分けるために覚えておく、受理したIDの数 */
const MAX_KNOWN_IDS = 5000;

export type Send = (data: string) => void;

interface Entry {
  id: string;
  json: string;
  /** 操作した人の、部屋の中での番号 */
  by: number;
  undoable: boolean;
  active: boolean;
  cost: number;
}

export class Room {
  readonly #members = new Set<Send>();
  readonly #bake: Bake;
  /** 焼き込んでいない操作。最後の `WINDOW` 個だけを取り消せる。配信と入室時の履歴で同じJSON文字列を使い回す */
  readonly #entries: Entry[] = [];
  /** 入室時の合言葉と、部屋の中での番号 */
  readonly #authors = new Map<string, number>();
  readonly #layers = new Set(new Picture().state.layers.map(({ id }) => id));
  readonly #knownIds = new Set<string>();
  readonly #chats: ChatMessage[] = [];
  #seq = 0;
  /** 最後の人が退室した時刻 */
  #emptySince = 0;
  /** 古い操作を焼き込んだ絵を、送る形にしたもの */
  #baked: string | null = null;
  #baking = false;
  /** 操作と会話の文字列の長さの合計 */
  #textLength = 0;

  constructor(bake: Bake) {
    this.#bake = bake;
  }

  get memberCount(): number {
    return this.#members.size;
  }

  /** 使っているメモリのおおよその量（バイト） */
  get bytes(): number {
    return (this.#baked?.length ?? 0) + this.#textLength + (this.#authors.size + this.#knownIds.size) * 100;
  }

  /** 最後の人が退室してから `lifetime` ミリ秒が過ぎたか。何も残っていない部屋では `unusedLifetime` を使う */
  isDisposable(lifetime: number, unusedLifetime: number): boolean {
    if (this.#members.size > 0) return false;
    const isUnused = this.#seq === 0 && this.#chats.length === 0;
    return performance.now() - this.#emptySince >= (isUnused ? unusedLifetime : lifetime);
  }

  /** 部屋の中での番号を返す。履歴を送ってから配信先に加える。途中で待たないので、間の操作や発言は抜けも重なりもしない */
  join(session: string, member: Send, welcome = member): number {
    const you = this.#authors.get(session) ?? this.#authors.size;
    this.#authors.set(session, you);
    const entries = this.#entries.map(({ json, by, active }) => `{"op":${json},"active":${active},"mine":${by === you}}`).join();
    welcome(`{"type":"welcome","seq":${this.#seq},"baked":${this.#baked},"entries":[${entries}],"chats":${JSON.stringify(this.#chats)}}`);
    this.#members.add(member);
    return you;
  }

  leave(member: Send): void {
    this.#members.delete(member);
    if (this.#members.size === 0) this.#emptySince = performance.now();
  }

  /** 操作を受理して全員に送る。受理しなければ理由を返す。再送された操作なら理由は空 */
  submit(op: Op, by: number): string | undefined {
    if (this.#knownIds.has(op.id)) return '';
    if (this.#entries.length >= WINDOW + MAX_WAITING) return 'サーバーが混み合っています。少し待ってから描いてください。';
    if (op.type === 'undo' || op.type === 'redo') {
      const target = this.#entries.findLast((entry) => entry.id === op.target);
      const active = op.type === 'redo';
      const isOld = this.#entries.indexOf(target!) < this.#entries.length - WINDOW;
      if (!target || isOld || target.by !== by || target.active === active || !target.undoable) return 'これより前の操作は取り消せません。';
      target.active = active;
    } else if (op.type === 'add') {
      if (this.#layers.size >= MAX_LAYERS) return `レイヤーは${MAX_LAYERS}枚までです。`;
      this.#layers.add(op.id);
    } else if (op.type === 'remove' && this.#layers.has(op.layer)) {
      if (this.#layers.size === 1) return '最後のレイヤーは削除できません。';
      this.#layers.delete(op.layer);
    }
    this.#remember(op.id);
    const json = JSON.stringify(op);
    if (op.type !== 'undo' && op.type !== 'redo') {
      this.#entries.push({ id: op.id, json, by, undoable: isUndoable(op), active: true, cost: costOf(op) });
      this.#textLength += json.length;
      if (this.#entries.length >= WINDOW + BATCH) void this.#bakeOldest();
    }
    this.broadcast(`{"type":"op","seq":${++this.#seq},"op":${json}}`);
    return undefined;
  }

  /** 再送された発言は無視する */
  chat(chat: ChatMessage): void {
    if (this.#chats.some(({ id }) => id === chat.id)) return;
    this.#chats.push(chat);
    this.#textLength += chat.text.length * 2;
    if (this.#chats.length > MAX_CHATS) this.#textLength -= this.#chats.shift()!.text.length * 2;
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

  /** 取り消せなくなった操作を焼き込む。終わるまでは一覧に残し、その間に入室した人にも渡す */
  async #bakeOldest(): Promise<void> {
    if (this.#baking) return;
    this.#baking = true;
    while (this.#entries.length >= WINDOW + BATCH) {
      let count = 0;
      let cost = 0;
      while (count < BATCH && cost < MAX_BATCH_COST) cost += this.#entries[count++]!.cost;
      const ops = this.#entries.slice(0, count).filter(({ active }) => active).map(({ json }) => json);
      if (ops.length > 0) this.#baked = await this.#bake(this.#baked, ops);
      for (const { json } of this.#entries.splice(0, count)) this.#textLength -= json.length;
    }
    this.#baking = false;
  }
}
