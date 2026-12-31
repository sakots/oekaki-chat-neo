import type { MemberInfo } from '../shared/protocol.ts';
import { numberOf } from './chat.ts';
import { element } from './dom.ts';

/** 全員に見せる、部屋にいる人の一覧 */
export function setUpMembers() {
  const panel = element<HTMLDetailsElement>('members');
  const count = element('member-count');
  const list = element('member-list');
  // 狭い画面では会話の欄が低いので、閉じて人数だけを見せる
  panel.open = !matchMedia('(max-width: 760px)').matches;

  return function show(members: readonly MemberInfo[], you: number): void {
    count.textContent = `${members.length}人`;
    list.replaceChildren(...members.map((member) => {
      const item = document.createElement('li');
      const name = document.createElement('b');
      name.textContent = member.name;
      item.append(name, numberOf(member));
      if (member.by === you) item.append('（あなた）');
      return item;
    }));
  };
}

/** `before` にいて `after` にいない人 */
export function missing(before: readonly MemberInfo[], after: readonly MemberInfo[]): MemberInfo[] {
  return before.filter(({ by }) => !after.some((member) => member.by === by));
}
