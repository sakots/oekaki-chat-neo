import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CANVAS_HEIGHT, CANVAS_WIDTH } from '../shared/op.ts';
import type { BanInfo, Report } from '../shared/protocol.ts';
import type { Room, RoomRecord } from './room.ts';

/** 部屋ごとではない、運営者の記録 */
interface AdminRecord {
  bans: readonly BanInfo[];
  reports: readonly Report[];
}

/** 再起動の後に続けるための記録を、フォルダーに保存する。同じフォルダーを使うサーバーは1つに限る */
export class Store {
  readonly #roomsDir: string;
  readonly #adminPath: string;
  /** ファイルのある部屋のIDと、保存した部屋とその版。読み込んだだけの部屋は undefined */
  readonly #saved = new Map<string, { room: Room; version: number } | undefined>();
  #savedAdmin = '';
  #saving = Promise.resolve();

  constructor(dir: string) {
    this.#roomsDir = join(dir, 'rooms');
    this.#adminPath = join(dir, 'admin.json');
    // 入室時の合言葉と接続元のIPを含むので、他のユーザーに読ませない
    mkdirSync(this.#roomsDir, { recursive: true, mode: 0o700 });
  }

  /** キャンバスの大きさが違う部屋は返さない。その記録は、次の保存で消える */
  loadRooms(): RoomRecord[] {
    const records: RoomRecord[] = [];
    for (const name of readdirSync(this.#roomsDir)) {
      const path = join(this.#roomsDir, name);
      if (name.endsWith('.json')) records.push(read(path) as RoomRecord);
      else if (name.endsWith('.tmp')) rmSync(path);
    }
    for (const { id } of records) this.#saved.set(id, undefined);
    const usable = records.filter(({ canvas }) => canvas?.[0] === CANVAS_WIDTH && canvas[1] === CANVAS_HEIGHT);
    if (usable.length < records.length) console.log(`キャンバスの大きさが変わったため、保存済みの部屋を${records.length - usable.length}件消します。`);
    return usable;
  }

  loadAdmin(): { bans: BanInfo[]; reports: Report[] } | undefined {
    return existsSync(this.#adminPath) ? read(this.#adminPath) as { bans: BanInfo[]; reports: Report[] } : undefined;
  }

  /** 変わった分を保存し、なくなった部屋の記録を消す。失敗した分は、次に呼ばれたときにやり直す */
  save(rooms: ReadonlyMap<string, Room>, admin: () => AdminRecord): Promise<void> {
    this.#saving = this.#saving
      .then(() => this.#saveChanges(rooms, admin))
      .catch((error: unknown) => console.error('部屋を保存できません。', error));
    return this.#saving;
  }

  async #saveChanges(rooms: ReadonlyMap<string, Room>, admin: () => AdminRecord): Promise<void> {
    const adminJson = JSON.stringify(admin());
    if (adminJson !== this.#savedAdmin) {
      await replace(this.#adminPath, adminJson);
      this.#savedAdmin = adminJson;
    }
    for (const [id, room] of rooms) {
      const { version } = room;
      const saved = this.#saved.get(id);
      if (saved?.room === room && saved.version === version) continue;
      await replace(this.#pathOf(id), room.record(id));
      this.#saved.set(id, { room, version });
    }
    for (const id of this.#saved.keys()) {
      if (rooms.has(id)) continue;
      await rm(this.#pathOf(id), { force: true });
      this.#saved.delete(id);
    }
  }

  /** 大文字と小文字を区別しない環境でも重ならない名前にする */
  #pathOf(id: string): string {
    return join(this.#roomsDir, `${Buffer.from(id).toString('hex')}.json`);
  }
}

function read(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`記録を読めません。直すか、別の場所へ移してから起動してください: ${path}`, { cause: error });
  }
}

/** 途中で止まっても前の内容が残るように、書き終えてから置き換える */
async function replace(path: string, text: string): Promise<void> {
  const temporary = `${path}.tmp`;
  await writeFile(temporary, text, { mode: 0o600, flush: true });
  await rename(temporary, path);
}
