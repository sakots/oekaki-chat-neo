import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import type { AddressInfo } from 'node:net';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { json } from 'node:stream/consumers';
import type { Notice } from '../shared/notice.ts';
import { KEYS, changeSettings, settingsOf } from './settings.ts';
import type { Settings } from './settings.ts';

const LOG_LINES = 500;
/** ウィンドウの再読み込みを、閉じたと見なさない時間 */
const CLOSE_DELAY = 5000;

export type State = 'stopped' | 'preparing' | 'starting' | 'running' | 'stopping';

export interface Status {
  state: State;
  /** 参加者に渡せるURL。トンネルを使うときは、公開URLが決まるまで空 */
  urls: string[];
  /** 起動できなかった、または途中で止まった理由 */
  error?: string;
  settings: Settings;
}

interface Options {
  envPath: string;
  serverPath: string;
  /** サーバーを動かせるようにする。`watch` に渡した出力は、記録に出る */
  prepare: (watch: (output: Readable) => void) => Promise<void>;
  onQuit: () => void;
}

/** 手元のPCだけで待ち受ける管理ウィンドウと、そこから動かすサーバー */
export async function createLauncher({ envPath, serverPath, prepare, onQuit }: Options) {
  const token = randomBytes(24).toString('base64url');
  const windows = new Set<ServerResponse>();
  const log: string[] = [];
  let state: State = 'stopped';
  let urls: string[] = [];
  let error: string | undefined;
  let child: ChildProcess | undefined;
  let quitting: Promise<void> | undefined;

  const readEnv = () => existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
  const status = (): Status => ({ state, urls, error, settings: settingsOf(readEnv()) });
  const send = (event: string, data: unknown, to: Iterable<ServerResponse> = windows) => {
    for (const window of to) window.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const enter = (next: State) => {
    state = next;
    send('status', status());
  };
  const write = (line: string) => {
    log.push(line);
    if (log.length > LOG_LINES) log.shift();
    send('log', [line]);
  };
  const watch = (output: Readable) => {
    createInterface({ input: output }).on('line', write);
  };

  async function start(settings: Settings): Promise<void> {
    if (state !== 'stopped') return;
    error = undefined;
    try {
      const before = readEnv();
      const after = changeSettings(before, settings);
      if (after !== before) writeFileSync(envPath, after, { mode: 0o600 });
      enter('preparing');
      await prepare(watch);
      if (quitting) return;
      run();
    } catch (reason) {
      error = (reason as Error).message;
      enter('stopped');
    }
  }

  function run(): void {
    // 起動した環境の値は .env より優先されるので、表示と食い違わないように外す
    const env = { ...process.env };
    for (const key of KEYS) delete env[key];
    const server = fork(serverPath, { env, execArgv: [`--env-file-if-exists=${envPath}`], silent: true });
    child = server;
    enter('starting');
    let reason: string | undefined;
    for (const output of [server.stdout!, server.stderr!]) {
      watch(output);
      createInterface({ input: output }).on('line', (line) => { reason = line.match(/^Error: (.+)/)?.[1] ?? reason; });
    }
    server.on('message', (notice: Notice) => {
      urls = notice.type === 'listening' ? notice.urls : notice.url ? [notice.url] : [];
      enter(state === 'starting' ? 'running' : state);
    });
    server.on('close', () => {
      if (state !== 'stopping') error = reason ?? `${state === 'starting' ? '起動できませんでした' : 'サーバーが止まりました'}。下の記録を確かめてください。`;
      child = undefined;
      urls = [];
      enter('stopped');
    });
  }

  async function stop(): Promise<void> {
    if (!child) return;
    const closed = once(child, 'close');
    if (state !== 'stopping') {
      enter('stopping');
      // Windowsのkillは保存する間もなく終わらせるので、通信で頼む
      if (child.connected) child.send('stop');
    }
    await closed;
  }

  function quit(): Promise<void> {
    return quitting ??= (async () => {
      await stop();
      send('quit', null);
      for (const window of windows) window.end();
      server.close();
      onQuit();
    })();
  }

  function openWindow(response: ServerResponse): void {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    windows.add(response);
    send('status', status(), [response]);
    send('log', log, [response]);
    response.on('close', () => {
      windows.delete(response);
      setTimeout(() => {
        if (windows.size === 0 && state === 'stopped') void quit();
      }, CLOSE_DELAY).unref();
    });
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { pathname, searchParams } = new URL(request.url!, 'http://localhost');
    const route = `${request.method} ${pathname}`;
    const file = FILES.get(route);
    if (file) {
      response.writeHead(200, { 'content-type': file.type, 'cache-control': 'no-store' }).end(file.read());
      return;
    }
    // 他のサイトからも 127.0.0.1 に要求を送れるので、起動ごとの鍵を確かめる
    if (!isSame(String(request.headers['x-token'] ?? searchParams.get('token')), token)) {
      response.writeHead(403).end();
      return;
    }
    if (route === 'GET /events') {
      openWindow(response);
      return;
    }
    if (route === 'POST /start') void start(await json(request) as Settings);
    else if (route === 'POST /stop') void stop();
    else if (route === 'POST /quit') void quit();
    response.writeHead(204).end();
  }

  const server = createServer((request, response) => void handle(request, response));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/#${token}`,
    status,
    quit,
  };
}

const source = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
/** 部品を入れる前にも開くので、ビルドせずに渡す */
const FILES = new Map([
  ['GET /', { type: 'text/html; charset=utf-8', read: () => source('page.html') }],
  ['GET /page.js', { type: 'text/javascript; charset=utf-8', read: () => stripTypeScriptTypes(source('page.ts')) }],
]);

function isSame(a: string, b: string): boolean {
  const hash = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(hash(a), hash(b));
}
