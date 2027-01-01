import { spawn } from 'node:child_process';
import type { Notice } from '../shared/notice.ts';

const REOPEN_DELAY = 5000;

interface Tunnel {
  command: string;
  args: (target: string) => string[];
  /** 接続元のIPを入れるヘッダー。利用者が付けた値を、トンネルが必ず上書きするもの */
  addressHeader: string;
  /** 出力に現れる公開URL */
  url: RegExp;
}

export const TUNNELS = new Map<string, Tunnel>([
  ['tailscale', {
    command: 'tailscale',
    args: (target) => ['funnel', target],
    addressHeader: 'x-forwarded-for',
    url: /https:\/\/[\w.-]+\.ts\.net\b/,
  }],
  ['cloudflare', {
    command: 'cloudflared',
    args: (target) => ['tunnel', '--no-autoupdate', '--url', target],
    addressHeader: 'cf-connecting-ip',
    // 失敗したときのログには、APIのURLが出る
    url: /https:\/\/(?!api\.)[\w-]+\.trycloudflare\.com\b/,
  }],
]);

/** トンネルを開く。サーバーが終わるときに閉じる */
export function openTunnel(tunnel: Tunnel, target: string, reopening = false): void {
  const child = spawn(tunnel.command, tunnel.args(target), { stdio: ['inherit', 'pipe', 'pipe'] });
  const close = () => child.kill();
  process.once('exit', close);

  let opened = false;
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (text: string) => {
      process.stderr.write(text);
      if (opened) return;
      output += text;
      const url = output.match(tunnel.url)?.[0];
      if (!url) return;
      opened = true;
      console.log(`\n公開URL: ${url}/\n管理画面: ${url}/admin\n`);
      process.send?.({ type: 'public', url: `${url}/` } satisfies Notice);
    });
  }
  child.on('error', (error: NodeJS.ErrnoException) => {
    console.error(error.code === 'ENOENT' ? `${tunnel.command} が見つかりません。READMEの「インターネットに公開する」を見て入れてください。` : error);
  });
  child.on('close', () => {
    process.off('exit', close);
    // 1度も開けないのは設定の誤り。開いた後なら、部屋の絵を失わないようにサーバーは残す
    if (!opened && !reopening) process.exit(1);
    process.send?.({ type: 'public', url: null } satisfies Notice);
    console.error(`トンネルが閉じました。${REOPEN_DELAY / 1000}秒後に開き直します。`);
    setTimeout(openTunnel, REOPEN_DELAY, tunnel, target, true);
  });
}
