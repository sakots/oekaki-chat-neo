import { parseEnv } from 'node:util';

/** 公開する範囲。tailscale と cloudflare は、TUNNEL の値と同じ */
export type Scope = 'local' | 'lan' | 'tailscale' | 'cloudflare';

export interface Settings {
  scope: Scope;
  port: string;
  adminPassword: string;
}

/** 管理ウィンドウで変えられる環境変数 */
export const KEYS = ['HOST', 'PORT', 'TUNNEL', 'ADMIN_PASSWORD'];

export function settingsOf(text: string): Settings {
  const { HOST, PORT, TUNNEL, ADMIN_PASSWORD } = parseEnv(text);
  return {
    scope: TUNNEL ? TUNNEL as Scope : !HOST || HOST === '127.0.0.1' ? 'local' : 'lan',
    port: PORT || '3000',
    adminPassword: ADMIN_PASSWORD ?? '',
  };
}

/** `.env` の、変わった項目の行だけを書き換える */
export function changeSettings(text: string, { scope, port, adminPassword }: Settings): string {
  const current = settingsOf(text);
  if (adminPassword !== current.adminPassword) text = assign(text, 'ADMIN_PASSWORD', adminPassword);
  if (scope !== current.scope) {
    text = assign(text, 'HOST', scope === 'lan' ? '0.0.0.0' : '');
    text = assign(text, 'TUNNEL', scope === 'lan' || scope === 'local' ? '' : scope);
  }
  if (port !== current.port) text = assign(text, 'PORT', port);
  return text;
}

function assign(text: string, key: string, value: string): string {
  // .env には引用符のエスケープがないので、値を読み戻せる引用符を選ぶ
  for (const quote of value ? ["'", '"', '`'] : ['']) {
    const changed = replaceLine(text, key, `${key}=${quote}${value}${quote}`);
    if ((parseEnv(changed)[key] ?? '') === value) return changed;
  }
  throw new Error(`この文字の組み合わせは使えません。' と " と \` を混ぜないでください。`);
}

function replaceLine(text: string, key: string, line: string): string {
  let written = false;
  const changed = text.replace(new RegExp(`^[ \\t]*(?:export[ \\t]+)?${key}[ \\t]*=.*(\\r?\\n|$)`, 'gm'), (_, end: string) => {
    if (written) return '';
    written = true;
    return line + end;
  });
  if (written) return changed;
  const end = text.includes('\r\n') ? '\r\n' : '\n';
  return `${text}${text && !text.endsWith('\n') ? end : ''}${line}${end}`;
}
