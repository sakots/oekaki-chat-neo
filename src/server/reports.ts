import type { Report } from '../shared/protocol.ts';

const MAX_REPORTS = 100;

/** 運営者への通報。直近の分だけを持ち、すべてをログに書く */
export class Reports {
  #reports: Report[];
  #nextId: number;

  constructor(saved: Report[] = []) {
    this.#reports = saved;
    this.#nextId = (saved.at(-1)?.id ?? -1) + 1;
  }

  get all(): readonly Report[] {
    return this.#reports;
  }

  add(report: Omit<Report, 'id' | 'at'>): void {
    this.#reports.push({ ...report, id: this.#nextId++, at: Date.now() });
    if (this.#reports.length > MAX_REPORTS) this.#reports.shift();
    // JSONにすると改行が残らず、通報の文で偽の行を作れない
    console.log('通報', JSON.stringify(report));
  }

  dismiss(id: number): void {
    this.#reports = this.#reports.filter((report) => report.id !== id);
  }
}
