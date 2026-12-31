import { MAX_TITLE_LENGTH } from '../shared/protocol.ts';
import { element } from './dom.ts';
import { randomId } from './id.ts';
import { roomSettings } from './room-settings.ts';

/** ボタンを押したら、部屋の設定を聞いて、新しい部屋へ移る */
export function setUpCreateRoom(button: HTMLElement): void {
  const dialog = element<HTMLDialogElement>('create');
  const titleInput = element<HTMLInputElement>('create-title');
  const listedInput = element<HTMLInputElement>('create-listed');

  button.onclick = () => dialog.showModal();
  element('cancel-create').onclick = () => dialog.close();
  titleInput.oninput = () => titleInput.setCustomValidity('');
  element<HTMLFormElement>('create-form').onsubmit = (event) => {
    event.preventDefault();
    const title = titleInput.value.trim();
    // maxlength は絵文字を2文字以上に数えるので使わない
    if ([...title].length > MAX_TITLE_LENGTH) {
      titleInput.setCustomValidity(`部屋の名前は${MAX_TITLE_LENGTH}文字までで入力してください。`);
      titleInput.reportValidity();
      return;
    }
    const room = randomId();
    roomSettings.keep(room, { title, listed: listedInput.checked });
    location.assign(`/room/${room}`);
  };
}
