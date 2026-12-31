import { readFile } from 'node:fs/promises';
import * as http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { HEARTBEAT_INTERVAL, MAX_MEMBERS, isRoomId, parseClientMessage } from '../shared/protocol.ts';
import type { Op } from '../shared/op.ts';
import type { ClientMessage, LiveMessage, ServerMessage } from '../shared/protocol.ts';
import { RateLimit } from './rate-limit.ts';
import { Room } from './room.ts';
import type { Send } from './room.ts';

const MAX_ROOMS = 50;
const MAX_PAYLOAD = 64 * 1024;
/** 送信待ちがこれを超えた接続は切り、再接続で同期させる。履歴の一括送信より大きくする */
const MAX_BUFFERED = 32 * 1024 * 1024;

const ASSETS: Record<string, string> = {
  '/main.js': 'text/javascript; charset=utf-8',
  '/style.css': 'text/css; charset=utf-8',
};

const HEADERS = {
  'Cache-Control': 'no-cache',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
};

export function createServer(clientDir: URL): http.Server {
  const server = http.createServer((request, response) => {
    void serveFile(clientDir, request, response);
  });
  const sockets = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: MAX_PAYLOAD,
    verifyClient: ({ req }: { req: http.IncomingMessage }) => isSameOrigin(req),
  });
  const rooms = new Map<string, Room>();
  const responding = new WeakSet<WebSocket>();

  sockets.on('connection', (socket) => {
    responding.add(socket);
    socket.on('pong', () => responding.add(socket));
    acceptConnection(rooms, socket);
  });

  const heartbeat = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!responding.delete(socket)) {
        socket.terminate();
        continue;
      }
      socket.ping();
      send(socket, { type: 'heartbeat' });
    }
  }, HEARTBEAT_INTERVAL);
  server.on('close', () => clearInterval(heartbeat));
  return server;
}

function acceptConnection(rooms: Map<string, Room>, socket: WebSocket): void {
  const opLimit = new RateLimit(10, 120);
  const liveLimit = new RateLimit(60, 600);
  const chatLimit = new RateLimit(1, 10);
  let joined: { id: string; name: string; room: Room; author: number } | undefined;
  /** 中継している途中の線 */
  let liveId: string | undefined;

  const deliver: Send = (data) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > MAX_BUFFERED) socket.terminate();
    else socket.send(data);
  };

  const refuse = (reason: string) => {
    send(socket, { type: 'refused', reason });
    socket.close(1008);
  };

  const join = ({ room: id, name, session }: Extract<ClientMessage, { type: 'join' }>) => {
    let room = rooms.get(id);
    if (!room) {
      if (rooms.size >= MAX_ROOMS) return refuse('サーバーの部屋の数が上限に達しています。');
      room = new Room();
      rooms.set(id, room);
    }
    if (room.memberCount >= MAX_MEMBERS) return refuse('この部屋は満員です。');
    joined = { id, name, room, author: room.join(session, deliver) };
  };

  const submit = ({ room, author }: { room: Room; author: number }, op: Op) => {
    const reason = opLimit.take() ? room.submit(op, author) : '続けて操作しすぎているため、一部の操作を取り消しました。';
    if (reason !== undefined) {
      send(socket, { type: 'rejected', id: op.id, reason });
      if (liveId === op.id) cancelLive(room);
    }
    if (liveId === op.id) liveId = undefined;
  };

  const relayLive = (room: Room, message: LiveMessage) => {
    if (message.style) {
      cancelLive(room);
      liveId = message.id;
    }
    // 上限を超えた分は中継しない。確定した線は全員に届くので、絵は食い違わない
    if (message.id === liveId && liveLimit.take()) room.broadcast(JSON.stringify(message), deliver);
  };

  const cancelLive = (room: Room) => {
    if (liveId === undefined) return;
    room.broadcast(JSON.stringify({ type: 'cancel', id: liveId } satisfies ServerMessage), deliver);
    liveId = undefined;
  };

  const chat = ({ name, room }: { name: string; room: Room }, { id, text }: { id: string; text: string }) => {
    if (chatLimit.take()) room.chat({ id, name, text, at: Date.now() });
    else send(socket, { type: 'rejected', id, reason: '続けて発言しすぎています。少し待ってから送ってください。' });
  };

  socket.on('message', (data, isBinary) => {
    // close() の後も、相手が応じるまでは届く
    if (socket.readyState !== WebSocket.OPEN) return;
    const message = isBinary ? null : parseClientMessage(String(data));
    if (message?.type === 'join' && !joined) join(message);
    else if (message?.type === 'op' && joined) submit(joined, message.op);
    else if (message?.type === 'live' && joined) relayLive(joined.room, message);
    else if (message?.type === 'chat' && joined) chat(joined, message);
    else refuse('通信の内容が正しくありません。ページを再読み込みしてください。');
  });
  // 大きすぎる受信などの後始末は close で行う。未処理の error でサーバーを止めない
  socket.on('error', () => {});
  socket.on('close', () => {
    if (!joined) return;
    joined.room.leave(deliver);
    cancelLive(joined.room);
    if (joined.room.isDisposable) rooms.delete(joined.id);
  });
}

function send(socket: WebSocket, message: ServerMessage): void {
  socket.send(JSON.stringify(message));
}

/** 別のサイトのページから、手元のサーバーへ接続されるのを防ぐ。ブラウザ以外は Origin を送らない */
function isSameOrigin({ headers: { origin, host } }: http.IncomingMessage): boolean {
  return origin === undefined || URL.parse(origin)?.host === host;
}

async function serveFile(clientDir: URL, request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
  const path = request.url?.split('?')[0] ?? '/';
  const isPage = path === '/' || (path.startsWith('/room/') && isRoomId(path.slice('/room/'.length)));
  const type = isPage ? 'text/html; charset=utf-8' : ASSETS[path];
  if (type === undefined) {
    response.writeHead(404, HEADERS).end();
    return;
  }
  try {
    const body = await readFile(new URL(isPage ? 'index.html' : path.slice(1), clientDir));
    response.writeHead(200, { ...HEADERS, 'Content-Type': type }).end(body);
  } catch (error) {
    console.error('画面のファイルを読めません。pnpm build を実行してください。', error);
    response.writeHead(500, HEADERS).end();
  }
}
