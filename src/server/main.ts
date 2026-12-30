import { networkInterfaces } from 'node:os';
import { createServer } from './server.ts';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);

// src/server と dist/server のどちらから起動しても、同じ dist/client を指す
createServer(new URL('../../dist/client/', import.meta.url)).listen(port, host, () => {
  const addresses = host === '0.0.0.0' || host === '::' ? localAddresses() : [host];
  for (const address of addresses) {
    console.log(`http://${address.includes(':') ? `[${address}]` : address}:${port}/`);
  }
});

function localAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .filter(({ family }) => family === 'IPv4')
    .map(({ address }) => address);
}
