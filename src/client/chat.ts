import { MAX_CHAT_LENGTH } from '../shared/protocol.ts';
import type { ChatMessage, ClientMessage } from '../shared/protocol.ts';
import { element } from './dom.ts';

type OutgoingChat = Extract<ClientMessage, { type: 'chat' }>;

export function setUpChat(send: (message: OutgoingChat) => void, nextId: () => string) {
  const list = element('chat-log');
  const input = element<HTMLInputElement>('chat-text');
  const button = element<HTMLFormElement>('chat-form').querySelector('button')!;
  /** 届いたか確定していない自分の発言 */
  const pending = new Map<string, OutgoingChat>();

  function append(chats: readonly ChatMessage[]): void {
    // 過去の会話を読んでいる間は、位置を動かさない
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    for (const chat of chats) pending.delete(chat.id);
    list.append(...chats.map(renderChat));
    if (atBottom) list.scrollTop = list.scrollHeight;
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
    restore(chats: readonly ChatMessage[]): void {
      list.replaceChildren();
      append(chats);
      for (const message of pending.values()) send(message);
      button.disabled = false;
    },
    append,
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

function renderChat({ name, text, at }: ChatMessage): HTMLLIElement {
  const item = document.createElement('li');
  const author = document.createElement('b');
  const time = document.createElement('time');
  const body = document.createElement('p');
  const date = new Date(at);
  author.textContent = name;
  time.dateTime = date.toISOString();
  time.textContent = date.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
  body.textContent = text;
  item.append(author, time, body);
  return item;
}
