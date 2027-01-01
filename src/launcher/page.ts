import type { State, Status } from './launcher.ts';
import type { Settings } from './settings.ts';

const LABELS: Record<State, string> = {
  stopped: '停止中',
  preparing: '準備中',
  starting: '起動中',
  running: '動作中',
  stopping: '保存して停止中',
};
/** 記録に出たURLのうち、押せるようにするもの。参加者が通報に書いたURLは含めない */
const APPROVAL_URL = /https:\/\/login\.tailscale\.com\/\S+/;

const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const token = location.hash.slice(1);
const form = find<HTMLFormElement>('settings');
const password = find<HTMLInputElement>('password');
const port = find<HTMLInputElement>('port');
const log = find('log');
const scopes = form.elements.namedItem('scope') as RadioNodeList;
let filled = false;
/** 記録の最後を見ているか。さかのぼって読んでいる間は動かさない */
let following = true;

const post = (path: string, body?: Settings) =>
  void fetch(path, { method: 'POST', headers: { 'x-token': token }, body: JSON.stringify(body) });

function showError(text = ''): void {
  find('error').textContent = text;
  find('error').hidden = !text;
}

function showScope(): void {
  find('need-cloudflare').hidden = scopes.value !== 'cloudflare';
  find('need-tailscale').hidden = scopes.value !== 'tailscale';
  password.required = scopes.value === 'cloudflare' || scopes.value === 'tailscale';
}

function showStatus({ state, urls, error, settings }: Status): void {
  find('state').textContent = LABELS[state];
  find('state').className = state;
  showError(error);
  // 入力の途中で上書きしない
  if (!filled || state !== 'stopped') {
    scopes.value = settings.scope;
    password.value = settings.adminPassword;
    port.value = settings.port;
    filled = true;
    showScope();
  }
  form.hidden = state !== 'stopped';
  find('stop').hidden = state !== 'starting' && state !== 'running';
  find('running').hidden = state !== 'running';
  find('waiting').hidden = urls.length > 0;
  find('urls').replaceChildren(...urls.toSorted((a, b) => Number(isLocal(a)) - Number(isLocal(b))).map(urlRow));
}

const isLocal = (url: string) => url.startsWith('http://127.0.0.1:');

function urlRow(url: string): HTMLLIElement {
  const row = document.createElement('li');
  row.className = 'row';
  const text = document.createElement('span');
  text.className = 'grow';
  text.append(link(url, url), isLocal(url) ? '（このPCだけで開けます）' : '');
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'コピー';
  copy.addEventListener('click', async () => {
    await navigator.clipboard.writeText(url);
    copy.textContent = 'コピーしました';
    setTimeout(() => { copy.textContent = 'コピー'; }, 2000);
  });
  row.append(text, copy, link(`${url}admin`, '管理画面'));
  return row;
}

function link(url: string, text: string): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener';
  anchor.textContent = text;
  return anchor;
}

function addLog(lines: string[]): void {
  for (const line of lines) {
    const row = document.createElement('div');
    const url = line.match(APPROVAL_URL)?.[0];
    if (url) {
      const [before, after] = line.split(url, 2);
      row.append(before!, link(url, url), after!);
    } else {
      row.textContent = line || ' ';
    }
    log.append(row);
  }
  followLog();
}

function followLog(): void {
  if (following) log.scrollTop = log.scrollHeight;
}

log.addEventListener('scroll', () => { following = log.scrollHeight - log.scrollTop - log.clientHeight < 20; });
new ResizeObserver(followLog).observe(log);
form.addEventListener('change', showScope);
form.addEventListener('submit', (event) => {
  event.preventDefault();
  post('/start', { scope: scopes.value as Settings['scope'], port: port.value, adminPassword: password.value });
});
find('show-password').addEventListener('click', ({ currentTarget }) => {
  const shown = password.type === 'password';
  password.type = shown ? 'text' : 'password';
  (currentTarget as HTMLElement).textContent = shown ? '隠す' : '表示';
  (currentTarget as HTMLElement).ariaPressed = String(shown);
});
find('stop').addEventListener('click', () => post('/stop'));
find('quit').addEventListener('click', () => post('/quit'));

const events = new EventSource(`/events?token=${token}`);
events.addEventListener('open', () => log.replaceChildren());
events.addEventListener('status', ({ data }) => showStatus(JSON.parse(data) as Status));
events.addEventListener('log', ({ data }) => addLog(JSON.parse(data) as string[]));
events.addEventListener('quit', () => {
  events.close();
  close();
  showEnd('終了', '終了しました。このウィンドウを閉じてください。');
});
events.addEventListener('error', () => showEnd('切断', 'つながりが切れました。start-windows.cmd をもう一度開いてください。'));

function showEnd(state: string, message: string): void {
  find('state').textContent = state;
  find('state').className = '';
  find('running').hidden = true;
  find('stop').hidden = true;
  form.hidden = true;
  showError(message);
}
