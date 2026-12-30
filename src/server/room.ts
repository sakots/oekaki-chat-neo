import type { DrawOp, SequencedOp } from '../shared/protocol.ts';

const MAX_HISTORY_LENGTH = 16_000_000;

export type Send = (data: string) => void;

export class Room {
  readonly #members = new Set<Send>();
  /** 連番順の操作。配信と入室時の履歴で同じJSON文字列を使い回す */
  readonly #history: string[] = [];
  readonly #opIds = new Set<string>();
  readonly #maxHistoryLength: number;
  #historyLength = 0;

  constructor(maxHistoryLength = MAX_HISTORY_LENGTH) {
    this.#maxHistoryLength = maxHistoryLength;
  }

  get memberCount(): number {
    return this.#members.size;
  }

  get isDisposable(): boolean {
    return this.#members.size === 0 && this.#history.length === 0;
  }

  /** 履歴を送ってから配信先に加える。途中で待たないので、間の操作は抜けも重なりもしない */
  join(member: Send): void {
    member(`{"type":"welcome","ops":[${this.#history.join()}]}`);
    this.#members.add(member);
  }

  leave(member: Send): void {
    this.#members.delete(member);
  }

  draw(op: DrawOp): 'accepted' | 'duplicate' | 'full' {
    if (this.#opIds.has(op.id)) return 'duplicate';
    const sequenced: SequencedOp = { seq: this.#history.length + 1, ...op };
    const json = JSON.stringify(sequenced);
    if (this.#historyLength + json.length > this.#maxHistoryLength) return 'full';
    this.#opIds.add(op.id);
    this.#history.push(json);
    this.#historyLength += json.length;
    this.#broadcast(`{"type":"draw","op":${json}}`);
    return 'accepted';
  }

  #broadcast(data: string): void {
    for (const send of this.#members) send(data);
  }
}
