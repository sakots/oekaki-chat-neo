import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { Notice } from '../shared/notice.ts';
import { MAX_PASSWORD_LENGTH } from '../shared/protocol.ts';
import { DEFAULTS, createServer } from './server.ts';
import { TUNNELS, openTunnel } from './tunnel.ts';

const MIN_PASSWORD_LENGTH = 12;
const host = process.env.HOST || '127.0.0.1';
const tunnel = tunnelFrom(process.env.TUNNEL);

// src/server と dist/server のどちらから起動しても、同じ dist/client と data を指す
const hours = limitFrom('ROOM_LIFETIME_HOURS');
const megabytes = limitFrom('MAX_MEMORY_MB');
const server = createServer(new URL('../../dist/client/', import.meta.url), {
  addressHeader: tunnel?.addressHeader ?? process.env.ADDRESS_HEADER?.toLowerCase(),
  maxConnections: limitFrom('MAX_CONNECTIONS') ?? DEFAULTS.maxConnections,
  maxConnectionsPerAddress: limitFrom('MAX_CONNECTIONS_PER_IP') ?? DEFAULTS.maxConnectionsPerAddress,
  adminPassword: adminPassword(),
  roomLifetime: hours === undefined ? DEFAULTS.roomLifetime : hours * 60 * 60 * 1000,
  maxMemory: megabytes === undefined ? DEFAULTS.maxMemory : megabytes * 1024 * 1024,
  dataDir: process.env.DATA_DIR || fileURLToPath(new URL('../../data/', import.meta.url)),
});
// 端末と pnpm の両方から続けて届いても、保存の途中で終わらないように、すべて受ける。
// process.exit() で終わると exit が起き、トンネルも閉じる
const stop = async () => {
  await server.stop();
  process.exit();
};
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
// 管理ウィンドウから起動したときは、止める指示が通信で届く。管理ウィンドウが落ちると、通信が切れる
process.on('message', stop);
process.on('disconnect', stop);

const requestedPort = Number(process.env.PORT || 3000);
// ws もこのエラーを受けて投げ直すので、先に受ける
server.prependListener('error', (error: NodeJS.ErrnoException) => {
  throw error.code === 'EADDRINUSE' ? new Error(`ポート ${requestedPort} は、ほかのソフトが使っています。`) : error;
});
server.listen(requestedPort, host, () => {
  const { port } = server.address() as AddressInfo;
  if (tunnel) {
    process.send?.({ type: 'listening', urls: [] } satisfies Notice);
    openTunnel(tunnel, `http://127.0.0.1:${port}`);
    return;
  }
  const addresses = host === '0.0.0.0' || host === '::' ? localAddresses() : [host];
  const urls = addresses.map((address) => `http://${address.includes(':') ? `[${address}]` : address}:${port}/`);
  for (const url of urls) console.log(url);
  process.send?.({ type: 'listening', urls } satisfies Notice);
});

/** 荒らし対策が効かない設定では公開しない */
function tunnelFrom(name: string | undefined) {
  if (!name) return undefined;
  const tunnel = TUNNELS.get(name);
  if (!tunnel) throw new Error(`TUNNEL には ${[...TUNNELS.keys()].join(' か ')} を指定してください: ${name}`);
  if (!process.env.ADMIN_PASSWORD) throw new Error('TUNNEL を使うときは、ADMIN_PASSWORD を指定してください。');
  // 直接つなげる人は、接続元のIPを偽れる
  if (host !== '127.0.0.1') throw new Error('TUNNEL を使うときは、HOST を指定しないでください。');
  return tunnel;
}

/** 総当たりで見つかる短い合言葉では起動しない */
function adminPassword(): string | undefined {
  const password = process.env.ADMIN_PASSWORD || undefined;
  if (password !== undefined && (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH)) {
    throw new Error(`ADMIN_PASSWORD は${MIN_PASSWORD_LENGTH}〜${MAX_PASSWORD_LENGTH}文字にしてください。`);
  }
  return password;
}

/** 書き間違えた値で上限がなくならないように、正の数でなければ起動しない */
function limitFrom(name: string): number | undefined {
  const text = process.env[name];
  if (!text) return undefined;
  const value = Number(text);
  if (!(value > 0)) throw new Error(`${name} には正の数を指定してください: ${text}`);
  return value;
}

function localAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .filter(({ family }) => family === 'IPv4')
    .map(({ address }) => address);
}
