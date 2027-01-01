import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createLauncher } from './launcher.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const envPath = join(root, '.env');
/** 開いている管理ウィンドウのURL。もう一度開いたときに、同じものにつなぐ */
const urlPath = join(root, 'data', 'launcher-url');

const opened = await findOpened();
if (opened) {
  openWindow(opened);
} else {
  if (!existsSync(envPath)) copyFileSync(join(root, '.env.example'), envPath);
  const { url, quit } = await createLauncher({
    envPath,
    serverPath: join(root, 'dist/server/main.js'),
    prepare,
    onQuit: () => {
      rmSync(urlPath, { force: true });
      process.exit();
    },
  });
  mkdirSync(join(root, 'data'), { recursive: true, mode: 0o700 });
  writeFileSync(urlPath, url, { mode: 0o600 });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => void quit());
  console.log('絵チャNEOの管理ウィンドウを開きました。この黒い画面を閉じると、サーバーも終わります。');
  openWindow(url);
}

async function findOpened(): Promise<string | undefined> {
  if (!existsSync(urlPath)) return undefined;
  const url = readFileSync(urlPath, 'utf8');
  const { origin, hash } = new URL(url);
  try {
    const { status } = await fetch(`${origin}/ping`, { headers: { 'x-token': hash.slice(1) } });
    return status === 204 ? url : undefined;
  } catch {
    // 強制終了で残った記録
    return undefined;
  }
}

function openWindow(url: string): void {
  if (process.platform !== 'win32') {
    console.log(url);
    return;
  }
  spawn(`start "" msedge --app="${url}" || start "" "${url}"`, { shell: true, stdio: 'ignore', windowsHide: true });
}

/** 部品は、入れた時から変わったときだけ入れる。ビルドは速いので、更新を見落とさないように毎回行う */
async function prepare(watch: (output: Readable) => void): Promise<void> {
  const lockPath = join(root, 'pnpm-lock.yaml');
  const installedPath = join(root, 'node_modules', '.launcher-lock.yaml');
  if (!existsSync(installedPath) || readFileSync(installedPath, 'utf8') !== readFileSync(lockPath, 'utf8')) {
    const { packageManager } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { packageManager: string };
    await run(`npx --yes ${packageManager} install --frozen-lockfile`, watch, '部品を入れられませんでした。インターネットにつながっているか確かめてください。');
    copyFileSync(lockPath, installedPath);
  }
  await run('node --run build', watch, 'ビルドに失敗しました。下の記録を確かめてください。');
}

async function run(command: string, watch: (output: Readable) => void, failure: string): Promise<void> {
  // npx はWindowsでは .cmd なので、シェルを通す。CI は、途中で質問させないため
  const child = spawn(command, { cwd: root, shell: true, windowsHide: true, env: { ...process.env, CI: 'true' }, stdio: ['ignore', 'pipe', 'pipe'] });
  watch(child.stdout);
  watch(child.stderr);
  const [code] = await once(child, 'close') as [number | null];
  if (code !== 0) throw new Error(failure);
}
