import { deflateSync } from 'node:zlib';
import { MAX_LAYERS, isUndoable } from '../shared/op.ts';
import type { Op, PictureOp } from '../shared/op.ts';
import { Picture } from '../shared/picture.ts';
import { WINDOW } from '../shared/protocol.ts';
import type { BakedPicture, ChatMessage } from '../shared/protocol.ts';

const MAX_CHATS = 200;
/** 再送を見分けるために覚えておく、受理したIDの数 */
const MAX_KNOWN_IDS = 5000;

export type Send = (data: string) => void;

interface Entry {
  op: PictureOp;
  json: string;
  /** 操作した人の、部屋の中での番号 */
  by: number;
  active: boolean;
}

export class Room {
  readonly #members = new Set<Send>();
  /** 直近の操作。配信と入室時の履歴で同じJSON文字列を使い回す */
  readonly #entries: Entry[] = [];
  /** 入室時の合言葉と、部屋の中での番号 */
  readonly #authors = new Map<string, number>();
  readonly #layers = new Set(new Picture().state.layers.map(({ id }) => id));
  readonly #knownIds = new Set<string>();
  readonly #chats: ChatMessage[] = [];
  #seq = 0;
  /** 最後の人が退室した時刻 */
  #emptySince = 0;
  /** 古い操作を焼き込んだ絵と、それを送る形にしたもの */
  #picture: Picture | undefined;
  #baked: BakedPicture | null = null;

  get memberCount(): number {
    return this.#members.size;
  }

  /** 誰もおらず、何も残っていないか、最後の人が退室してから `lifetime` ミリ秒が過ぎたか */
  isDisposable(lifetime: number): boolean {
    if (this.#members.size > 0) return false;
    return (this.#seq === 0 && this.#chats.length === 0) || performance.now() - this.#emptySince >= lifetime;
  }

  /** 部屋の中での番号を返す。履歴を送ってから配信先に加える。途中で待たないので、間の操作や発言は抜けも重なりもしない */
  join(session: string, member: Send): number {
    const you = this.#authors.get(session) ?? this.#authors.size;
    this.#authors.set(session, you);
    if (this.#picture) this.#baked ??= bake(this.#picture);
    const entries = this.#entries.map(({ json, by, active }) => `{"op":${json},"active":${active},"mine":${by === you}}`).join();
    const [baked, chats] = [this.#baked, this.#chats].map((value) => JSON.stringify(value));
    member(`{"type":"welcome","seq":${this.#seq},"baked":${baked},"entries":[${entries}],"chats":${chats}}`);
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
    if (op.type === 'undo' || op.type === 'redo') {
      const target = this.#entries.find((entry) => entry.op.id === op.target);
      const active = op.type === 'redo';
      if (!target || target.by !== by || target.active === active || !isUndoable(target.op)) return 'これより前の操作は取り消せません。';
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
      this.#entries.push({ op, json, by, active: true });
      if (this.#entries.length > WINDOW) this.#bakeOldest();
    }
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
    const { op, active } = this.#entries.shift()!;
    if (!active) return;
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
