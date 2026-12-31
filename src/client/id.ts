/** LANのHTTPでは crypto.randomUUID を使えないので、乱数から作る */
export function randomId(): string {
  return Array.from(crypto.getRandomValues(new Uint32Array(3)), (value) => value.toString(36)).join('');
}
