import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createLauncher } from '../src/launcher/launcher.ts';
import { changeSettings, settingsOf } from '../src/launcher/settings.ts';

test('変えた設定の行だけを書き換える', () => {
  const before = '# メモ\r\nADMIN_PASSWORD=old\r\n# PORT=3000\r\nMAX_MEMORY_MB=100 # 残す\r\nHOST=192.168.1.5\r\n';
  const settings = settingsOf(before);
  assert.deepEqual(settings, { scope: 'lan', port: '3000', adminPassword: 'old' });
  assert.equal(changeSettings(before, settings), before);
  assert.equal(
    changeSettings(before, { scope: 'cloudflare', port: '8080', adminPassword: '' }),
    "# メモ\r\nADMIN_PASSWORD=\r\n# PORT=3000\r\nMAX_MEMORY_MB=100 # 残す\r\nHOST=\r\nTUNNEL='cloudflare'\r\nPORT='8080'\r\n",
  );
});

test('記号を含む合言葉も、そのまま読み戻せる', () => {
  for (const adminPassword of ["it's # a $& pass\\n", '"double" quoted', ' 空白で始まる ', `'"mixed"'`]) {
    const text = changeSettings('ADMIN_PASSWORD=a\nADMIN_PASSWORD=b', { scope: 'local', port: '3000', adminPassword });
    assert.equal(settingsOf(text).adminPassword, adminPassword);
    assert.equal(text.split('ADMIN_PASSWORD').length, 2);
  }
  assert.throws(() => changeSettings('', { scope: 'local', port: '3000', adminPassword: `'"\`` }), /使えません/);
});

async function launch(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'launcher-'));
  const envPath = join(dir, '.env');
  const dataDir = join(dir, 'data');
  await writeFile(envPath, `DATA_DIR=${dataDir}\n`);
  let exited = false;
  const launcher = await createLauncher({ envPath, serverPath: 'src/server/main.ts', prepare: async () => {}, onQuit: () => { exited = true; } });
  t.after(async () => {
    await launcher.quit();
    await rm(dir, { recursive: true });
  });
  const { origin, hash } = new URL(launcher.url);
  const token = hash.slice(1);
  const post = (path: string, body?: unknown, key = token) =>
    fetch(origin + path, { method: 'POST', headers: { 'x-token': key }, body: JSON.stringify(body) });
  return { launcher, origin, token, dataDir, envPath, post, exited: () => exited };
}

const occupyPort = async () => {
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  return { server, port: String((server.address() as AddressInfo).port) };
};

async function until(check: () => boolean): Promise<void> {
  while (!check()) await new Promise((resolve) => setTimeout(resolve, 20));
}

test('設定を保存して起動し、部屋の記録を保存してから止まる', { timeout: 20_000 }, async (t) => {
  const { launcher, dataDir, envPath, post, exited } = await launch(t);
  const { server, port } = await occupyPort();
  t.after(() => server.close());
  const settings = { scope: 'local', port, adminPassword: 'long enough password' };

  assert.equal((await post('/start', settings)).status, 204);
  await until(() => launcher.status().state === 'stopped');
  assert.match(launcher.status().error ?? '', new RegExp(`${port}.*使って`));

  server.close();
  await post('/start', settings);
  await until(() => launcher.status().state === 'running');
  assert.deepEqual(launcher.status().urls, [`http://127.0.0.1:${port}/`]);
  assert.equal(launcher.status().error, undefined);
  assert.equal((await fetch(`http://127.0.0.1:${port}/rooms`)).status, 200);
  assert.match(await readFile(envPath, 'utf8'), /^DATA_DIR=.+\nADMIN_PASSWORD='long enough password'\n/);

  assert.equal(existsSync(join(dataDir, 'admin.json')), false);
  await post('/stop');
  await until(() => launcher.status().state === 'stopped');
  assert.equal(existsSync(join(dataDir, 'admin.json')), true);
  assert.equal(launcher.status().error, undefined);

  await post('/start', settings);
  await until(() => launcher.status().state === 'running');
  await post('/quit');
  await until(exited);
  await assert.rejects(fetch(`http://127.0.0.1:${port}/rooms`));
});

test('鍵のない要求を断る', { timeout: 20_000 }, async (t) => {
  const { launcher, origin, token, post } = await launch(t);
  for (const key of ['', 'wrong', `${token}x`]) {
    assert.equal((await post('/start', { scope: 'local', port: '0', adminPassword: '' }, key)).status, 403);
    assert.equal((await post('/quit', undefined, key)).status, 403);
    assert.equal((await fetch(`${origin}/events?token=${key}`)).status, 403);
  }
  assert.equal(launcher.status().state, 'stopped');
  assert.doesNotMatch(await (await fetch(origin)).text(), new RegExp(token));
});

test('管理ウィンドウのプロセスが落ちたら、サーバーは保存して終わる', { timeout: 20_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'launcher-'));
  t.after(() => rm(dir, { recursive: true }));
  const envPath = join(dir, '.env');
  await writeFile(envPath, `DATA_DIR=${join(dir, 'data')}\n`);
  const launcher = spawn(process.execPath, ['--input-type=module', '-e', `
    import { createLauncher } from './src/launcher/launcher.ts';
    const launcher = await createLauncher({ envPath: ${JSON.stringify(envPath)}, serverPath: 'src/server/main.ts', prepare: async () => {}, onQuit() {} });
    const { origin, hash } = new URL(launcher.url);
    await fetch(origin + '/start', { method: 'POST', headers: { 'x-token': hash.slice(1) }, body: JSON.stringify({ scope: 'local', port: '0', adminPassword: '' }) });
    setInterval(() => { if (launcher.status().state === 'running') console.log(launcher.status().urls[0]); }, 20);
  `], { stdio: ['ignore', 'pipe', 'inherit'] });
  const [url] = await once(createInterface({ input: launcher.stdout }), 'line') as [string];
  launcher.kill('SIGKILL');
  await until(() => existsSync(join(dir, 'data', 'admin.json')));
  await assert.rejects(async () => {
    for (;;) await fetch(url);
  });
});
