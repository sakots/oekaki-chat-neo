import { networkInterfaces } from 'node:os';
import { DEFAULTS, createServer } from './server.ts';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);

// src/server と dist/server のどちらから起動しても、同じ dist/client を指す
const hours = limitFrom('ROOM_LIFETIME_HOURS');
const megabytes = limitFrom('MAX_MEMORY_MB');
const server = createServer(new URL('../../dist/client/', import.meta.url), {
  addressHeader: process.env.ADDRESS_HEADER?.toLowerCase(),
  maxConnections: limitFrom('MAX_CONNECTIONS') ?? DEFAULTS.maxConnections,
  maxConnectionsPerAddress: limitFrom('MAX_CONNECTIONS_PER_IP') ?? DEFAULTS.maxConnectionsPerAddress,
  password: process.env.CREATE_PASSWORD || undefined,
  roomLifetime: hours === undefined ? DEFAULTS.roomLifetime : hours * 60 * 60 * 1000,
  maxMemory: megabytes === undefined ? DEFAULTS.maxMemory : megabytes * 1024 * 1024,
});
server.listen(port, host, () => {
  const addresses = host === '0.0.0.0' || host === '::' ? localAddresses() : [host];
  for (const address of addresses) {
    console.log(`http://${address.includes(':') ? `[${address}]` : address}:${port}/`);
  }
});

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
