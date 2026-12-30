import { CANVAS_HEIGHT, CANVAS_WIDTH, MAX_NAME_LENGTH, MAX_SIZE, clampX, clampY, isRoomId } from '../shared/protocol.ts';
import type { DrawOp, ServerMessage, Tool } from '../shared/protocol.ts';
import { Connection } from './connection.ts';
import { OpLog } from './op-log.ts';
import { clear, drawOp } from './render.ts';
import { Stroke } from './stroke.ts';

const SEND_INTERVAL = 40;
const NAME_KEY = 'oekaki-chat-neo:name';
const PALETTE = [
  '#2b2b33', '#7a7f8a', '#ffffff', '#c8372d', '#ef8a3c', '#f4cf4f',
  '#5da04f', '#3f9fb5', '#3a5fa8', '#7d529e', '#f0a3b5', '#f6d7bd',
];

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id} がありません`);
  return found as T;
}

/** LANのHTTPでは crypto.randomUUID を使えないので、乱数から作る */
function randomId(): string {
  return Array.from(crypto.getRandomValues(new Uint32Array(3)), (value) => value.toString(36)).join('');
}

const roomId = location.pathname.slice('/room/'.length);
if (isRoomId(roomId)) setUpRoom(roomId);
else setUpLobby();

function setUpLobby(): void {
  element('lobby').hidden = false;
  element('create-room').onclick = () => location.assign(`/room/${randomId()}`);
}

function setUpRoom(room: string): void {
  const entry = element('entry');
  const entryError = element('entry-error');
  const enter = element<HTMLButtonElement>('enter');
  const nameInput = element<HTMLInputElement>('name');
  const roomView = element('room');
  const status = element('status');

  const sessionId = randomId();
  let messageCount = 0;
  const nextId = () => `${sessionId}-${messageCount++}`;

  let connection: Connection | undefined;
  let noticeTimer = 0;
  const board = setUpBoard((op) => connection?.send({ type: 'draw', op }), nextId);

  function receive(message: ServerMessage): void {
    switch (message.type) {
      case 'welcome':
        entry.hidden = true;
        roomView.hidden = false;
        status.textContent = '';
        board.restore(message.ops);
        break;
      case 'draw':
        if (!board.confirm(message.op)) connection?.reconnect();
        break;
      case 'rejected':
        board.reject(message.id);
        status.textContent = message.reason;
        clearTimeout(noticeTimer);
        noticeTimer = window.setTimeout(() => (status.textContent = ''), 5000);
        break;
      case 'refused':
        board.disable();
        roomView.hidden = true;
        entry.hidden = false;
        entryError.textContent = message.reason;
        enter.disabled = false;
        break;
    }
  }

  function disconnected(): void {
    clearTimeout(noticeTimer);
    board.disable();
    status.textContent = '切断中：再接続しています…';
    entryError.textContent = 'サーバーに接続できません。再接続しています…';
  }

  entry.hidden = false;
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
    connection = new Connection(room, name, receive, disconnected);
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

function setUpBoard(send: (op: DrawOp) => void, nextId: () => string) {
  const canvas = element<HTMLCanvasElement>('canvas');
  const base = document.createElement('canvas');
  canvas.width = base.width = CANVAS_WIDTH;
  canvas.height = base.height = CANVAS_HEIGHT;
  const view = canvas.getContext('2d', { alpha: false })!;
  // GPUの違いで輪郭の画素が変わらないように、確定した絵はCPUで描く
  const confirmed = base.getContext('2d', { alpha: false, willReadFrequently: true })!;
  const currentPen = setUpTools();

  const log = new OpLog();
  let online = false;
  let active: { pointerId: number; pen: ReturnType<typeof currentPen>; stroke: Stroke; timer: number } | undefined;
  let frame = 0;

  function render(): void {
    frame = 0;
    view.drawImage(base, 0, 0);
    for (const op of log.pending) drawOp(view, op);
    if (active) drawOp(view, { ...active.pen, points: active.stroke.points });
  }

  function requestRender(): void {
    frame ||= requestAnimationFrame(render);
  }

  function addPoint(stroke: Stroke, event: PointerEvent): void {
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * CANVAS_WIDTH;
    const y = ((event.clientY - rect.top) / rect.height) * CANVAS_HEIGHT;
    stroke.add(clampX(Math.round(x * 10) / 10), clampY(Math.round(y * 10) / 10));
  }

  function finish(): void {
    if (!active) return;
    clearInterval(active.timer);
    active.stroke.flush();
    active = undefined;
    requestRender();
  }

  canvas.onpointerdown = (event) => {
    if (!online || active || event.button !== 0) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    const pen = currentPen();
    const stroke = new Stroke((points) => {
      const op = { id: nextId(), ...pen, points };
      log.add(op);
      send(op);
    });
    active = {
      pointerId: event.pointerId,
      pen,
      stroke,
      timer: window.setInterval(() => stroke.flush(), SEND_INTERVAL),
    };
    addPoint(stroke, event);
    requestRender();
  };
  canvas.onpointermove = (event) => {
    if (event.pointerId !== active?.pointerId) return;
    // LANのHTTPでは getCoalescedEvents がない
    const events = event.getCoalescedEvents?.() ?? [];
    for (const each of events.length > 0 ? events : [event]) addPoint(active.stroke, each);
    requestRender();
  };
  canvas.onpointerup = (event) => {
    if (event.pointerId !== active?.pointerId) return;
    addPoint(active.stroke, event);
    finish();
  };
  canvas.onpointercancel = canvas.onlostpointercapture = (event) => {
    if (event.pointerId === active?.pointerId) finish();
  };

  return {
    /** 履歴から描き直し、届いていなかった自分の操作を送り直す */
    restore(history: Parameters<OpLog['reset']>[0]): void {
      log.reset(history);
      clear(confirmed);
      for (const op of history) drawOp(confirmed, op);
      for (const op of log.pending) send(op);
      online = true;
      canvas.classList.remove('offline');
      requestRender();
    },
    confirm(op: Parameters<OpLog['confirm']>[0]): boolean {
      if (!log.confirm(op)) return false;
      drawOp(confirmed, op);
      requestRender();
      return true;
    },
    reject(id: string): void {
      log.reject(id);
      requestRender();
    },
    disable(): void {
      online = false;
      canvas.classList.add('offline');
      finish();
    },
  };
}

function setUpTools(): () => Pick<DrawOp, 'tool' | 'color' | 'size'> {
  const form = element<HTMLFormElement>('tools');
  const color = element<HTMLInputElement>('color');
  const size = element<HTMLInputElement>('size');
  const sizeValue = element<HTMLOutputElement>('size-value');
  const sizes: Record<Tool, number> = { pen: 4, eraser: 24 };
  const tool = () => new FormData(form).get('tool') as Tool;

  function showSize(): void {
    size.value = String(sizes[tool()]);
    sizeValue.value = size.value;
  }

  size.max = String(MAX_SIZE);
  size.oninput = () => {
    sizes[tool()] = size.valueAsNumber;
    showSize();
  };
  for (const radio of form.querySelectorAll<HTMLInputElement>('[name=tool]')) radio.onchange = showSize;
  form.onsubmit = (event) => event.preventDefault();
  element('palette').append(
    ...PALETTE.map((value) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.style.backgroundColor = value;
      button.title = button.ariaLabel = value;
      button.onclick = () => (color.value = value);
      return button;
    }),
  );
  showSize();

  return () => ({ tool: tool(), color: color.value, size: sizes[tool()] });
}
