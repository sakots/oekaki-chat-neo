import type { ClientMessage, PersonInfo } from '../shared/protocol.ts';
import { element } from './dom.ts';

const REFRESH_INTERVAL = 2000;

/** 運営者に見せる、参加者の一覧と追い出し */
export function setUpPeople(send: (message: ClientMessage) => void) {
  const panel = element<HTMLDetailsElement>('people');
  const list = element('people-list');
  /** 押している間にボタンが入れ替わらないように、人ごとの行を使い回す */
  const rows = new Map<number, { item: HTMLLIElement; label: HTMLElement }>();

  const refresh = () => {
    if (panel.open && !panel.hidden) send({ type: 'people' });
  };
  panel.ontoggle = refresh;
  setInterval(refresh, REFRESH_INTERVAL);

  function addRow(by: number, name: string) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    item.append(label);
    for (const [text, question, erase] of [
      ['追い出す', 'を追い出しますか？ 24時間、同じIPからは入室できなくなります。', false],
      ['絵と発言も消す', 'を追い出し、この人の絵（取り消せる範囲）と発言を消しますか？', true],
    ] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.onclick = () => {
        if (confirm(`${name} #${by} ${question}`)) send({ type: 'ban', by, erase });
      };
      item.append(button);
    }
    const row = { item, label };
    rows.set(by, row);
    return row;
  }

  return {
    enable(admin: boolean): void {
      panel.hidden = !admin;
      rows.clear();
      list.replaceChildren();
      refresh();
    },
    show(people: readonly PersonInfo[]): void {
      const others = people.filter(({ admin }) => !admin);
      for (const by of rows.keys()) if (!others.some((person) => person.by === by)) rows.delete(by);
      const items = others.map(({ by, name, online, drawn, drewAt }) => {
        const { item, label } = rows.get(by) ?? addRow(by, name);
        const time = drewAt === 0 ? '' : `、最後は${new Date(drewAt).toLocaleTimeString('ja-JP')}`;
        label.textContent = `${name} #${by}（${online ? '在室' : '退室'}、描画${drawn}回${time}）`;
        return item;
      });
      // 並びが同じなら触らない
      if (items.length !== list.children.length || items.some((item, i) => item !== list.children[i])) list.replaceChildren(...items);
      element('people-empty').hidden = others.length > 0;
    },
  };
}
