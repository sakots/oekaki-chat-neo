import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

/** 本物の cloudflared の代わりに `script` を置いて、サーバーを起動する */
async function start(t: TestContext, env: Record<string, string>, script?: string) {
  const bin = await mkdtemp(join(tmpdir(), 'tunnel-'));
  t.after(() => rm(bin, { recursive: true }));
  if (script) await writeFile(join(bin, 'cloudflared'), `#!${process.execPath}\n${script}`, { mode: 0o755 });
  const server = spawn(process.execPath, ['src/server/main.ts'], {
    env: { PATH: script ? `${bin}${delimiter}${process.env.PATH}` : bin, PORT: '0', DATA_DIR: join(bin, 'data'), TUNNEL: 'cloudflare', ADMIN_PASSWORD: 'long enough password', ...env },
  });
  t.after(() => server.kill('SIGKILL'));
  let output = '';
  for (const stream of [server.stdout, server.stderr]) stream.setEncoding('utf8').on('data', (text: string) => { output += text; });
  const closed = once(server, 'close');
  return {
    server,
    closed,
    output: () => output,
    async until(pattern: RegExp): Promise<RegExpMatchArray> {
      for (;;) {
        const match = output.match(pattern);
        if (match) return match;
        assert.equal(server.exitCode, null, output);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
  };
}

const OPEN = `
console.error('Post "https://api.trycloudflare.com/tunnel"');
console.error('pid=' + process.pid + ' target=' + process.argv.at(-1));
console.error('|  https://some-random-words.trycloudflare.com  |');
`;

test('公開URLを表示し、サーバーと一緒にトンネルを閉じる', { timeout: 20_000 }, async (t) => {
  const { server, closed, until } = await start(t, {}, `${OPEN}setInterval(() => {}, 1000);`);
  assert.equal((await until(/公開URL: (\S+)/))[1], 'https://some-random-words.trycloudflare.com/');
  const [, pid, target] = await until(/pid=(\d+) target=(\S+)/);
  assert.equal((await fetch(new URL('/ws', target))).status, 404);

  server.kill('SIGTERM');
  await closed;
  await assert.rejects(async () => {
    for (;;) {
      process.kill(Number(pid), 0);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }, { code: 'ESRCH' });
});

test('公開した後にトンネルが終了したら、サーバーを残して開き直す', { timeout: 20_000 }, async (t) => {
  const { until, server } = await start(t, {}, OPEN);
  await until(/公開URL[^]*公開URL/);
  assert.equal(server.exitCode, null);
});

for (const [name, env, script, message] of [
  ['合言葉がない', { ADMIN_PASSWORD: '' }, OPEN, /ADMIN_PASSWORD/],
  ['他の端末から直接つなげる', { HOST: '0.0.0.0' }, OPEN, /HOST/],
  ['知らないトンネルの', { TUNNEL: 'constructor' }, OPEN, /TUNNEL/],
  ['プログラムがない', {}, undefined, /cloudflared が見つかりません/],
  ['1度も開けない', {}, 'console.error("tunnel failed"); process.exit(1);', /tunnel failed/],
] as const) {
  test(`${name}ときは、理由を示して起動をやめる`, { timeout: 20_000 }, async (t) => {
    const { server, closed, output } = await start(t, env, script);
    await closed;
    assert.equal(server.exitCode, 1);
    assert.match(output(), message);
    assert.doesNotMatch(output(), /公開URL/);
  });
}
