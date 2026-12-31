import { deflateSync, inflateSync } from 'node:zlib';
import type { PictureOp } from '../shared/op.ts';
import { Picture } from '../shared/picture.ts';
import type { BakedPicture } from '../shared/protocol.ts';

/** 絵に操作を焼き込む。絵も操作も、送る形のJSON文字列で受け渡す */
export function bake(baked: string | null, ops: readonly string[]): string {
  const picture = baked === null ? new Picture() : unpack(JSON.parse(baked) as BakedPicture);
  for (const json of ops) {
    const op = JSON.parse(json) as PictureOp;
    picture.apply(op);
    if (op.type === 'remove') picture.forget(op.layer);
  }
  const layers = picture.state.layers.map(({ id }) => id).filter((id) => picture.existing(id));
  const pixels = Buffer.concat(layers.map((id) => new Uint8Array(picture.pixelsOf(id).buffer)));
  const result: BakedPicture = { state: picture.state, layers, pixels: deflateSync(pixels, { level: 1 }).toString('base64') };
  return JSON.stringify(result);
}

export function unpack({ state, layers, pixels }: BakedPicture): Picture {
  const data = new Uint8ClampedArray(inflateSync(Buffer.from(pixels, 'base64')));
  const size = data.length / layers.length;
  return new Picture(state, layers.map((id, i) => [id, data.slice(i * size, (i + 1) * size)]));
}
