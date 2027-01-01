import { CANVAS_HEIGHT, CANVAS_WIDTH, MAX_LAYERS, isUndoable } from '../shared/op.ts';
import type { Op } from '../shared/op.ts';
import { Picture } from '../shared/picture.ts';
import { WINDOW } from '../shared/protocol.ts';
import type { BakedPicture, ChatMessage, MemberInfo, PersonInfo, RoomInfo, RoomSettings, ServerMessage } from '../shared/protocol.ts';
import type { Bake } from './baker.ts';
import { costOf } from './cost.ts';

const MAX_CHATS = 200;
/** まとめて焼き込む操作の数と、計算時間の見積もりの合計（ミリ秒） */
export const BATCH = 100;
const MAX_BATCH_COST = 1000;
/** 焼き込みを待つ操作がこれを超えたら、新しい操作を断る */
export const MAX_WAITING = 1000;
/** 接続が切れてから退室とみなすまでの時間（ミリ秒）。リロードや一時的な切断を退室としない */
const LEAVE_DELAY = 10_000;
/** 再送を見分けるために覚えておく、受理したIDの数 */
const MAX_KNOWN_IDS = 5000;

export type Send = (data: string) => void;

export interface Person {
  session: string;
  name: string;
  /** 接続元のIP */
  address: string;
  admin: boolean;
}

/** 再起動の後に続けるための、部屋の記録 */
export interface RoomRecord {
  id: string;
  /** キャンバスの幅と高さ */
  canvas: [number, number];
  settings: RoomSettings;
  seq: number;
  baked: BakedPicture | null;
  entries: { op: Op; by: number; active: boolean }[];
  layers: string[];
  knownIds: string[];
  people: (Person & { drewAt: number })[];
  chats: ChatMessage[];
}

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
  readonly settings: RoomSettings;
  /** 配信先と、その人の番号 */
  readonly #members = new Map<Send, number>();
  /** 部屋にいるとみなす人の番号 */
  readonly #present = new Set<number>();
  /** 接続が切れた人を、退室とみなすタイマー */
  readonly #leaving = new Map<number, NodeJS.Timeout>();
  readonly #bake: Bake;
  /** 焼き込んでいない操作。最後の `WINDOW` 個だけを取り消せる。配信と入室時の履歴で同じJSON文字列を使い回す */
  readonly #entries: Entry[] = [];
  /** 入室時の合言葉と、部屋の中での番号 */
  readonly #authors = new Map<string, number>();
  /** 番号順に並べた、これまでに入室した人 */
  readonly #people: (Person & { drewAt: number })[] = [];
  readonly #layers = new Set(new Picture().state.layers.map(({ id }) => id));
  readonly #knownIds = new Set<string>();
  #chats: ChatMessage[] = [];
  #seq = 0;
  #version = 0;
  /** 最後の人が退室した時刻。引き継いだ部屋では、引き継いだ時刻 */
  #emptySince = performance.now();
  /** 古い操作を焼き込んだ絵を、送る形にしたもの */
  #baked: string | null = null;
  #baking = false;
  /** 操作と会話の文字列の長さの合計 */
  #textLength = 0;

  constructor(bake: Bake, settings: RoomSettings = { title: '', listed: true }) {
    this.#bake = bake;
    this.settings = settings;
  }

  static restore(bake: Bake, { settings, seq, baked, entries, layers, knownIds, people, chats }: RoomRecord): Room {
    const room = new Room(bake, settings);
    room.#seq = seq;
    room.#baked = baked && JSON.stringify(baked);
    for (const { op, by, active } of entries) room.#addEntry(op, JSON.stringify(op), by, active);
    room.#layers.clear();
    for (const id of layers) room.#layers.add(id);
    for (const id of knownIds) room.#knownIds.add(id);
    for (const person of people) room.#authors.set(person.session, room.#people.push(person) - 1);
    room.#chats = chats;
    for (const { text } of chats) room.#textLength += text.length * 2;
    // 待ちが上限に達していると、新しい操作からは始まらない
    void room.#bakeOldest();
    return room;
  }

  /** 記録する内容が変わるたびに増える */
  get version(): number {
    return this.#version;
  }

  /** `RoomRecord` のJSON */
  record(id: string): string {
    const entries = this.#entries.map(({ json, by, active }) => `{"op":${json},"by":${by},"active":${active}}`).join();
    const rest: Omit<RoomRecord, 'baked' | 'entries'> = {
      id, canvas: [CANVAS_WIDTH, CANVAS_HEIGHT], settings: this.settings, seq: this.#seq, layers: [...this.#layers], knownIds: [...this.#knownIds], people: this.#people, chats: this.#chats,
    };
    return `{"baked":${this.#baked},"entries":[${entries}],${JSON.stringify(rest).slice(1)}`;
  }

  get memberCount(): number {
    return this.#members.size;
  }

  get info(): Omit<RoomInfo, 'id'> {
    return { ...this.settings, members: this.#members.size, ops: this.#seq, chats: this.#chats.length };
  }

  /** 使っているメモリのおおよその量（バイト） */
  get bytes(): number {
    return (this.#baked?.length ?? 0) + this.#textLength + this.#authors.size * 300 + this.#knownIds.size * 100;
  }

  /** 最後の人が退室してから `lifetime` ミリ秒が過ぎたか。何も残っていない部屋では `unusedLifetime` を使う */
  isDisposable(lifetime: number, unusedLifetime: number): boolean {
    if (this.#members.size > 0) return false;
    const isUnused = this.#seq === 0 && this.#chats.length === 0;
    return performance.now() - this.#emptySince >= (isUnused ? unusedLifetime : lifetime);
  }

  /** 部屋の中での番号を返す。履歴を送ってから配信先に加える。途中で待たないので、間の操作や発言は抜けも重なりもしない */
  join(person: Person, member: Send, welcome = member, moderated = false): number {
    const you = this.#authors.get(person.session) ?? this.#authors.size;
    this.#authors.set(person.session, you);
    this.#people[you] = { ...person, drewAt: this.#people[you]?.drewAt ?? 0 };
    this.#version++;
    clearTimeout(this.#leaving.get(you));
    this.#present.add(you);
    const entries = this.#entries.map(({ json, by, active }) => `{"op":${json},"active":${active},"mine":${by === you}}`).join();
    welcome(`{"type":"welcome","title":${JSON.stringify(this.settings.title)},"listed":${this.settings.listed},"seq":${this.#seq},"baked":${this.#baked},"entries":[${entries}],"chats":${JSON.stringify(this.#chats)},"you":${you},"members":${JSON.stringify(this.#memberInfos())},"admin":${person.admin},"moderated":${moderated}}`);
    this.#members.set(member, you);
    this.#announceMembers(member);
    return you;
  }

  leave(member: Send): void {
    const by = this.#members.get(member);
    if (by === undefined) return;
    this.#members.delete(member);
    if (this.#members.size === 0) this.#emptySince = performance.now();
    clearTimeout(this.#leaving.get(by));
    this.#leaving.set(by, setTimeout(() => this.dismiss(by), LEAVE_DELAY).unref());
  }

  /** 接続が残っていなければ、退室とみなす */
  dismiss(by: number): void {
    clearTimeout(this.#leaving.get(by));
    this.#leaving.delete(by);
    if ([...this.#members.values()].includes(by) || !this.#present.delete(by)) return;
    this.#announceMembers();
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
    const person = this.#people[by];
    if (person) person.drewAt = Date.now();
    const json = JSON.stringify(op);
    if (op.type !== 'undo' && op.type !== 'redo') {
      this.#addEntry(op, json, by, true);
      void this.#bakeOldest();
    }
    this.#version++;
    this.broadcast(`{"type":"op","seq":${++this.#seq},"op":${json}}`);
    return undefined;
  }

  /** 再送された発言は無視する */
  chat(id: string, text: string, by: number): void {
    if (this.#chats.some((chat) => chat.id === id)) return;
    const { name, admin } = this.#people[by]!;
    const chat: ChatMessage = { id, name, text, at: Date.now(), by, admin };
    this.#chats.push(chat);
    this.#version++;
    this.#textLength += chat.text.length * 2;
    if (this.#chats.length > MAX_CHATS) this.#textLength -= this.#chats.shift()!.text.length * 2;
    this.broadcast(JSON.stringify({ type: 'chat', chat }));
  }

  announceSaved(by: number): void {
    const { name, admin } = this.#people[by]!;
    this.broadcast(JSON.stringify({ type: 'saved', member: { by, name, admin } } satisfies ServerMessage));
  }

  person(by: number): Person | undefined {
    return this.#people[by];
  }

  /** 部屋にいる人と、描いたものか発言が残っている人 */
  people(): PersonInfo[] {
    const online = new Set(this.#members.values());
    const drawn = new Map<number, number>();
    for (const { by, active } of this.#entries.slice(-WINDOW)) if (active) drawn.set(by, (drawn.get(by) ?? 0) + 1);
    const talked = new Set(this.#chats.map(({ by }) => by));
    return this.#people
      .map(({ name, admin, drewAt }, by) => ({ by, name, admin, online: online.has(by), drawn: drawn.get(by) ?? 0, drewAt }))
      .filter((person) => person.online || person.drawn > 0 || talked.has(person.by));
  }

  removeChat(id: string): void {
    this.#dropChats((chat) => chat.id === id);
    this.broadcast(JSON.stringify({ type: 'chatRemoved', id } satisfies ServerMessage));
  }

  /** 1人の、取り消せる操作とすべての発言を消す */
  erase(by: number): void {
    // 新しい順に取り消すと、画面側で描き直す量が少ない
    for (const entry of this.#entries.slice(-WINDOW).reverse()) {
      if (entry.by !== by || !entry.active || !entry.undoable) continue;
      entry.active = false;
      const seq = ++this.#seq;
      const op: Op = { type: 'undo', id: `erase-${seq}`, target: entry.id };
      this.broadcast(JSON.stringify({ type: 'op', seq, op } satisfies ServerMessage));
    }
    this.#dropChats((chat) => chat.by === by);
    this.broadcast(JSON.stringify({ type: 'erased', by } satisfies ServerMessage));
  }

  broadcast(data: string, except?: Send): void {
    for (const send of this.#members.keys()) if (send !== except) send(data);
  }

  #addEntry(op: Op, json: string, by: number, active: boolean): void {
    this.#entries.push({ id: op.id, json, by, undoable: isUndoable(op), active, cost: costOf(op) });
    this.#textLength += json.length;
  }

  #dropChats(isDropped: (chat: ChatMessage) => boolean): void {
    this.#chats = this.#chats.filter((chat) => {
      if (!isDropped(chat)) return true;
      this.#textLength -= chat.text.length * 2;
      return false;
    });
    this.#version++;
  }

  #memberInfos(): MemberInfo[] {
    return [...this.#present].sort((a, b) => a - b).map((by) => {
      const { name, admin } = this.#people[by]!;
      return { by, name, admin };
    });
  }

  #announceMembers(except?: Send): void {
    this.broadcast(JSON.stringify({ type: 'members', members: this.#memberInfos() } satisfies ServerMessage), except);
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
