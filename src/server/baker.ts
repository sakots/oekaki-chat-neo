import { extname } from 'node:path';
import { Worker } from 'node:worker_threads';

/** 絵に操作を焼き込んだ結果を返す */
export type Bake = (baked: string | null, ops: readonly string[]) => Promise<string>;

/** 頼まれた順に、別スレッドで焼き込む */
export function createBaker(): { bake: Bake; close: () => void } {
  // 開発では .ts を、ビルドした後は .js を直接動かす
  const worker = new Worker(new URL(`./bake-worker${extname(import.meta.url)}`, import.meta.url));
  const waiting: ((baked: string) => void)[] = [];
  worker.on('message', (message: unknown) => {
    // node --watch では、読み込んだファイルを知らせる Node.js のメッセージも届く
    if (typeof message === 'string') waiting.shift()!(message);
  });
  return {
    bake: (baked, ops) => new Promise((resolve) => {
      waiting.push(resolve);
      worker.postMessage({ baked, ops });
    }),
    close: () => void worker.terminate(),
  };
}
