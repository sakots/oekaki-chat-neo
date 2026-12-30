import type { DrawOp, SequencedOp } from '../shared/protocol.ts';

/** 確定済みの連番と、まだ確定していない自分の操作を管理する */
export class OpLog {
  #seq = 0;
  #pending: DrawOp[] = [];

  get pending(): readonly DrawOp[] {
    return this.#pending;
  }

  add(op: DrawOp): void {
    this.#pending.push(op);
  }

  /** 履歴で置き換える。履歴にない自分の操作は、送り直せるように残す */
  reset(history: readonly SequencedOp[]): void {
    this.#seq = history.length;
    if (this.#pending.length === 0) return;
    const confirmed = new Set(history.map(({ id }) => id));
    this.#pending = this.#pending.filter(({ id }) => !confirmed.has(id));
  }

  /** 確定した操作を受け取る。連番が続いていなければ false を返す */
  confirm(op: SequencedOp): boolean {
    if (op.seq !== this.#seq + 1) return false;
    this.#seq = op.seq;
    this.reject(op.id);
    return true;
  }

  reject(id: string): void {
    const index = this.#pending.findIndex((op) => op.id === id);
    if (index >= 0) this.#pending.splice(index, 1);
  }
}
