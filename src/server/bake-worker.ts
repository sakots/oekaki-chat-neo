import { parentPort } from 'node:worker_threads';
import { bake } from './bake.ts';

/** 焼き込みを1つずつ計算する別スレッド */
parentPort!.on('message', ({ baked, ops }: { baked: string | null; ops: string[] }) => {
  parentPort!.postMessage(bake(baked, ops));
});
