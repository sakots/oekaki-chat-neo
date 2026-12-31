import type { ClientMessage, ServerMessage } from '../shared/protocol.ts';
import { adminPassword } from './admin-password.ts';
import { Connection } from './connection.ts';
import { element } from './dom.ts';
import { randomId } from './id.ts';

const REFRESH_INTERVAL = 3000;

type Overview = Extract<ServerMessage, { type: 'overview' }>;

/** 運営者の管理画面 */
export function setUpAdmin(): void {
  const page = element('admin');
  const login = element<HTMLFormElement>('admin-login');
  const passwordInput = element<HTMLInputElement>('admin-password');
  const error = element('admin-error');
  const overview = element('admin-overview');
  let connection: Connection | undefined;
  /** 最後に表示した内容。変わらなければ、押しかけのボタンを入れ替えない */
  let shown = '';

  const send = (message: ClientMessage) => connection?.send(message);

  function receive(message: ServerMessage): void {
    if (message.type === 'overview') {
      adminPassword.keep(passwordInput.value);
      login.hidden = true;
      overview.hidden = false;
      error.textContent = '';
      show(message);
    } else if (message.type === 'refused') {
      connection = undefined;
      adminPassword.forget();
      login.hidden = false;
      overview.hidden = true;
      error.textContent = message.reason;
      passwordInput.select();
    }
  }

  function show(message: Overview): void {
    const text = JSON.stringify(message);
    if (text === shown) return;
    shown = text;
    const time = (at: number) => new Date(at).toLocaleString('ja-JP');
    fill('admin-reports', '通報はありません。', message.reports.toReversed().map(({ id, at, room, name, by, text }) =>
      row([roomLink(room), ` ${time(at)} ${name} #${by}「${text}」`], '済みにする', () => send({ type: 'dismissReport', id }))));
    fill('admin-rooms', '部屋はありません。', message.rooms.map(({ id, members, ops, chats }) =>
      row([roomLink(id), ` ${members}人・操作${ops}回・発言${chats}件`], '削除', () => {
        if (confirm(`部屋 ${id} を、絵と会話ごと削除しますか？ 元に戻せません。`)) send({ type: 'closeRoom', room: id });
      })));
    fill('admin-bans', '入室を禁止しているIPはありません。', message.bans.map(({ address, name, room, until }) =>
      row([`${address}（${name}、部屋 ${room}、${time(until)} まで）`], '解除', () => send({ type: 'unban', address }))));
  }

  function connect(): void {
    error.textContent = '';
    connection?.close();
    connection = new Connection({ type: 'admin', password: passwordInput.value }, receive, () => {
      error.textContent = '切断中：再接続しています…';
    });
  }

  page.hidden = false;
  login.onsubmit = (event) => {
    event.preventDefault();
    connect();
  };
  element('admin-create').onclick = () => location.assign(`/room/${randomId()}`);
  setInterval(() => {
    if (!overview.hidden) send({ type: 'overview' });
  }, REFRESH_INTERVAL);
  passwordInput.value = adminPassword.get();
  if (passwordInput.value !== '') connect();
}

function fill(id: string, empty: string, rows: readonly HTMLElement[]): void {
  const none = document.createElement('li');
  none.textContent = empty;
  element(id).replaceChildren(...(rows.length > 0 ? rows : [none]));
}

function row(content: readonly (Node | string)[], action: string, onClick: () => void): HTMLLIElement {
  const item = document.createElement('li');
  const text = document.createElement('span');
  const button = document.createElement('button');
  text.append(...content);
  button.type = 'button';
  button.textContent = action;
  button.onclick = onClick;
  item.append(text, button);
  return item;
}

function roomLink(id: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.href = `/room/${id}`;
  link.textContent = id;
  return link;
}
