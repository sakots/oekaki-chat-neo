import type { Op } from '../shared/op.ts';

/** 確定済みの連番と、まだ確定していない自分の操作を管理する */
export class OpLog {
  #seq = 0;
  #pending: Op[] = [];

  get pending(): readonly Op[] {
    return this.#pending;
  }

  add(op: Op): void {
    this.#pending.push(op);
  }

  /** 入室時の履歴に合わせる。履歴にない自分の操作は、送り直せるように残す */
  reset(seq: number, history: readonly Op[]): void {
    this.#seq = seq;
    const confirmed = new Set(history.map(({ id }) => id));
    this.#pending = this.#pending.filter(({ id }) => !confirmed.has(id));
  }

  /** 確定した操作を受け取る。連番が続いていなければ false を返す */
  confirm(seq: number, id: string): boolean {
    if (seq !== this.#seq + 1) return false;
    this.#seq = seq;
    this.settle(id);
    return true;
  }

  /** 確定を待つ操作から外す。待っていなければ false を返す */
  settle(id: string): boolean {
    const index = this.#pending.findIndex((op) => op.id === id);
    if (index < 0) return false;
    this.#pending.splice(index, 1);
    return true;
  }
}
