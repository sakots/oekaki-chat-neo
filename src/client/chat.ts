import { MAX_CHAT_LENGTH } from '../shared/protocol.ts';
import type { ChatMessage, ClientMessage, MemberInfo } from '../shared/protocol.ts';
import { element } from './dom.ts';

type OutgoingChat = Extract<ClientMessage, { type: 'chat' }>;

export function setUpChat(send: (message: ClientMessage) => void, nextId: () => string) {
  const list = element('chat-log');
  const input = element<HTMLInputElement>('chat-text');
  const button = element<HTMLFormElement>('chat-form').querySelector('button')!;
  /** 届いたか確定していない自分の発言 */
  const pending = new Map<string, OutgoingChat>();
  const items = new Map<string, HTMLLIElement>();
  let isAdmin = false;

  function append(chats: readonly ChatMessage[]): void {
    addItems(chats.map((chat) => {
      pending.delete(chat.id);
      const item = renderChat(chat);
      if (isAdmin) item.append(removeButton(chat));
      items.set(chat.id, item);
      return item;
    }));
  }

  function addItems(added: readonly HTMLLIElement[]): void {
    // 過去の会話を読んでいる間は、位置を動かさない
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    list.append(...added);
    if (atBottom) list.scrollTop = list.scrollHeight;
  }

  function removeButton({ id }: ChatMessage): HTMLButtonElement {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '消す';
    remove.onclick = () => send({ type: 'removeChat', id });
    return remove;
  }

  input.oninput = () => input.setCustomValidity('');
  element<HTMLFormElement>('chat-form').onsubmit = (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (text === '') return;
    // maxlength は絵文字を2文字以上に数えるので使わない
    if ([...text].length > MAX_CHAT_LENGTH) {
      input.setCustomValidity(`発言は${MAX_CHAT_LENGTH}文字までです。`);
      input.reportValidity();
      return;
    }
    const message: OutgoingChat = { type: 'chat', id: nextId(), text };
    pending.set(message.id, message);
    send(message);
    input.value = '';
  };

  return {
    /** 履歴で置き換え、届いていなかった自分の発言を送り直す */
    restore(chats: readonly ChatMessage[], admin: boolean): void {
      isAdmin = admin;
      items.clear();
      list.replaceChildren();
      append(chats);
      for (const message of pending.values()) send(message);
      button.disabled = false;
    },
    append,
    /** 入退室の知らせを出す */
    notify(member: MemberInfo, text: string): void {
      const item = createItem(member, Date.now());
      item.className = 'notice';
      item.querySelector('time')!.before(text);
      addItems([item]);
    },
    remove(id: string): void {
      items.get(id)?.remove();
      items.delete(id);
    },
    /** 1人の発言と、入退室や保存の知らせを消す */
    erase(by: number): void {
      for (const item of list.querySelectorAll(`[data-by="${by}"]`)) item.remove();
    },
    reject(id: string): void {
      const message = pending.get(id);
      if (!message) return;
      pending.delete(id);
      // 続きを入力していなければ、送れなかった文を戻す
      input.value ||= message.text;
    },
    disable(): void {
      // 既定の送信ボタンが無効な間は、Enterでも送信されない
      button.disabled = true;
    },
  };
}

/** 名前は誰でも名乗れるので、サーバーが決めた番号と印を添える */
export function numberOf({ by, admin }: Pick<MemberInfo, 'by' | 'admin'>): HTMLElement {
  const number = document.createElement('small');
  number.className = 'number';
  number.textContent = admin ? '運営者' : `#${by}`;
  number.classList.toggle('admin', admin);
  return number;
}

function renderChat(chat: ChatMessage): HTMLLIElement {
  const item = createItem(chat, chat.at);
  const body = document.createElement('p');
  body.textContent = chat.text;
  item.append(body);
  return item;
}

/** 名前と時刻だけの行 */
function createItem(member: MemberInfo, at: number): HTMLLIElement {
  const item = document.createElement('li');
  const name = document.createElement('b');
  const time = document.createElement('time');
  const date = new Date(at);
  item.dataset.by = String(member.by);
  name.textContent = member.name;
  time.dateTime = date.toISOString();
  time.textContent = date.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
  item.append(name, numberOf(member), time);
  return item;
}
