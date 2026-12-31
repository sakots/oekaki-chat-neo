/** ShiPainterNEOの既定と同じ、取り消せる回数 */
export const UNDO_LIMIT = 89;

/** 自分の操作の、取り消しとやり直しの順番 */
export class History {
  #ids: string[] = [];
  /** 取り消していない操作の数 */
  #position = 0;

  /** 操作を記録する。取り消した後なら、やり直せる操作を捨てる */
  push(id: string): void {
    this.#ids.splice(this.#position, Infinity, id);
    if (this.#ids.length > UNDO_LIMIT) this.#ids.shift();
    this.#position = this.#ids.length;
  }

  /** 次に取り消す操作 */
  undo(): string | undefined {
    return this.#position === 0 ? undefined : this.#ids[--this.#position];
  }

  /** 次にやり直す操作 */
  redo(): string | undefined {
    return this.#position === this.#ids.length ? undefined : this.#ids[this.#position++];
  }

  /** `keep` が false を返した操作を外す */
  retain(keep: (id: string) => boolean): void {
    this.#position = this.#ids.slice(0, this.#position).filter(keep).length;
    this.#ids = this.#ids.filter(keep);
  }

  clear(): void {
    this.retain(() => false);
  }
}
