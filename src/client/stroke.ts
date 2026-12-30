import { MAX_POINTS } from '../shared/protocol.ts';

/** 引いている途中の線を、端の点を共有する操作に区切る */
export class Stroke {
  readonly #emit: (points: number[]) => void;
  #points: number[] = [];
  #started = false;

  constructor(emit: (points: number[]) => void) {
    this.#emit = emit;
  }

  /** まだ区切っていない部分 */
  get points(): readonly number[] {
    return this.#points;
  }

  add(x: number, y: number): void {
    if (this.#points.at(-2) === x && this.#points.at(-1) === y) return;
    if (this.#points.length === MAX_POINTS * 2) this.flush();
    this.#points.push(x, y);
  }

  flush(): void {
    // 2回目以降は、前の操作と共有する点だけなら送るものがない
    if (this.#started && this.#points.length <= 2) return;
    this.#started = true;
    this.#emit(this.#points);
    this.#points = this.#points.slice(-2);
  }
}
