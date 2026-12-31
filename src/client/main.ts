import { MAX_NAME_LENGTH, isRoomId } from '../shared/protocol.ts';
import type { ClientMessage, MemberInfo, ServerMessage } from '../shared/protocol.ts';
import { adminPassword } from './admin-password.ts';
import { setUpAdmin } from './admin.ts';
import { setUpBoard, unpackPicture } from './board.ts';
import { setUpChat } from './chat.ts';
import { Connection } from './connection.ts';
import { element } from './dom.ts';
import { downloadPng } from './download.ts';
import { randomId } from './id.ts';
import { setUpLobby } from './lobby.ts';
import { missing, setUpMembers } from './members.ts';
import { setUpPeople } from './people.ts';
import { roomSettings } from './room-settings.ts';

const NAME_KEY = 'oekaki-chat-neo:name';

/** 同じタブで入り直したときに、自分の操作を取り消せるようにする合言葉 */
function sessionOf(room: string): string {
  const key = `oekaki-chat-neo:session:${room}`;
  const session = sessionStorage.getItem(key) ?? randomId();
  sessionStorage.setItem(key, session);
  return session;
}

const roomId = location.pathname.slice('/room/'.length);
if (isRoomId(roomId)) setUpRoom(roomId);
else if (location.pathname === '/admin') setUpAdmin();
else setUpLobby();

function setUpRoom(room: string): void {
  const entry = element('entry');
  const entryError = element('entry-error');
  const enter = element<HTMLButtonElement>('enter');
  const nameInput = element<HTMLInputElement>('name');
  const passwordField = element('password-field');
  const passwordInput = element<HTMLInputElement>('password');
  const roomView = element('room');
  const roomTitle = element('room-title');
  const status = element('status');
  const reportButton = element('open-report');
  const reportDialog = element<HTMLDialogElement>('report');
  const reportText = element<HTMLTextAreaElement>('report-text');

  const pageId = randomId();
  let messageCount = 0;
  const nextId = () => `${pageId}-${messageCount++}`;

  let connection: Connection | undefined;
  /** つなぐたびに送る、部屋の設定を含む要求 */
  let request: Extract<ClientMessage, { type: 'join' }>;
  let noticeTimer = 0;
  /** 接続をやり直すたびに変わる番号 */
  let visits = 0;
  /** 部屋の中での自分の番号 */
  let you = 0;
  let members: MemberInfo[] = [];
  const board = setUpBoard((message) => connection?.send(message), nextId);
  const showMembers = setUpMembers();
  const people = setUpPeople((message) => connection?.send(message));
  const chat = setUpChat((message) => connection?.send(message), nextId);

  async function receive(message: ServerMessage): Promise<void> {
    switch (message.type) {
      case 'welcome': {
        const visit = visits;
        const picture = await unpackPicture(message.baked);
        // 展開を待つ間に切断した
        if (visit !== visits) return;
        entry.hidden = true;
        roomView.hidden = false;
        board.restore(picture, message);
        const { title, listed } = message;
        Object.assign(request, { title, listed });
        roomSettings.keep(room, { title, listed });
        roomTitle.textContent = title;
        roomTitle.hidden = title === '';
        document.title = title === '' ? '絵チャNEO' : `${title} - 絵チャNEO`;
        if (message.admin) adminPassword.keep(passwordInput.value);
        chat.restore(message.chats, message.admin);
        you = message.you;
        members = message.members;
        showMembers(members, you);
        people.enable(message.admin);
        reportButton.hidden = !message.moderated || message.admin;
        status.textContent = '';
        break;
      }
      case 'op':
        if (!board.confirm(message.seq, message.op)) connection?.reconnect();
        break;
      case 'live':
        board.showLive(message);
        break;
      case 'cancel':
        board.cancelLive(message.id);
        break;
      case 'chat':
        chat.append([message.chat]);
        break;
      case 'chatRemoved':
        chat.remove(message.id);
        break;
      case 'saved':
        chat.notify(message.member, 'がキャンバスを保存しました');
        break;
      case 'erased':
        chat.erase(message.by);
        break;
      case 'members':
        for (const member of missing(members, message.members)) chat.notify(member, 'が退室しました');
        for (const member of missing(message.members, members)) chat.notify(member, 'が入室しました');
        members = message.members;
        showMembers(members, you);
        break;
      case 'people':
        people.show(message.people);
        break;
      case 'notice':
        showNotice(message.text);
        break;
      case 'rejected':
        board.reject(message.id);
        chat.reject(message.id);
        if (message.reason !== '') showNotice(message.reason);
        break;
      case 'refused':
        connection = undefined;
        board.disable();
        chat.disable();
        roomView.hidden = true;
        entry.hidden = false;
        entryError.textContent = message.reason;
        enter.disabled = false;
        if (message.needsPassword) {
          adminPassword.forget();
          passwordField.hidden = false;
          passwordInput.select();
        }
        break;
    }
  }

  function showNotice(text: string): void {
    status.textContent = text;
    clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => (status.textContent = ''), 5000);
  }

  function disconnected(): void {
    visits++;
    clearTimeout(noticeTimer);
    board.disable();
    chat.disable();
    status.textContent = '切断中：再接続しています…';
    entryError.textContent = 'サーバーに接続できません。再接続しています…';
  }

  entry.hidden = false;
  passwordInput.value = adminPassword.get();
  passwordField.hidden = passwordInput.value === '';
  nameInput.value = localStorage.getItem(NAME_KEY) ?? '';
  nameInput.focus();
  nameInput.oninput = () => nameInput.setCustomValidity('');
  element<HTMLFormElement>('entry-form').onsubmit = (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    // maxlength は絵文字を2文字以上に数えるので使わない
    if (name === '' || [...name].length > MAX_NAME_LENGTH) {
      nameInput.setCustomValidity(`表示名は1〜${MAX_NAME_LENGTH}文字で入力してください。`);
      nameInput.reportValidity();
      return;
    }
    localStorage.setItem(NAME_KEY, name);
    entryError.textContent = '';
    enter.disabled = true;
    request = { type: 'join', room, name, session: sessionOf(room), password: passwordInput.value, ...roomSettings.get(room) };
    connection = new Connection(request, receive, disconnected);
  };

  // ブラウザは離れたページを「戻る」用に残し、接続も続くことがあるので、自分で閉じる
  addEventListener('pagehide', () => connection?.close());
  addEventListener('pageshow', ({ persisted }) => {
    if (persisted) connection?.reconnect();
  });

  element('save-image').onclick = async () => {
    try {
      downloadPng(await board.toPng(), request.title);
      connection?.send({ type: 'saved' });
    } catch {
      showNotice('画像を保存できませんでした。');
    }
  };

  reportButton.onclick = () => reportDialog.showModal();
  element<HTMLFormElement>('report-form').onsubmit = (event) => {
    const text = reportText.value.trim();
    if (event.submitter?.id !== 'send-report' || text === '') return;
    connection?.send({ type: 'report', text });
    reportText.value = '';
  };

  const roomUrl = element<HTMLInputElement>('room-url');
  const copyUrl = element('copy-url');
  roomUrl.value = location.href;
  roomUrl.onfocus = () => roomUrl.select();
  copyUrl.onclick = () => {
    // LANのHTTPでは navigator.clipboard を使えない
    roomUrl.select();
    copyUrl.textContent = document.execCommand('copy') ? 'コピーしました' : 'Ctrl+Cでコピー';
    setTimeout(() => (copyUrl.textContent = 'コピー'), 2000);
  };
}
