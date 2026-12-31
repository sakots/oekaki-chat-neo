import { readFile } from 'node:fs/promises';
import { createHash, timingSafeEqual } from 'node:crypto';
import * as http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { HEARTBEAT_INTERVAL, MAX_MEMBERS, isRoomId, parseClientMessage } from '../shared/protocol.ts';
import type { Op } from '../shared/op.ts';
import type { ClientMessage, ListedRoom, LiveMessage, ServerMessage } from '../shared/protocol.ts';
import { createBaker } from './baker.ts';
import type { Bake } from './baker.ts';
import { costOf } from './cost.ts';
import { RateLimit } from './rate-limit.ts';
import { Reports } from './reports.ts';
import { Room } from './room.ts';
import type { Send } from './room.ts';
import { Store } from './store.ts';
import { Visitors, addressOf } from './visitors.ts';
import type { Visitor } from './visitors.ts';

const MAX_ROOMS = 50;
const MAX_PAYLOAD = 64 * 1024;
/** 変わった部屋を保存する間隔（ミリ秒）。強制的に止まったときに失う、最大の時間になる */
const SAVE_INTERVAL = 30_000;

export interface Options {
  /** 接続元のIPを読むヘッダー（小文字）。リバースプロキシの後ろで動かすときだけ指定する */
  addressHeader?: string | undefined;
  /** 同時接続数の、全体と接続元ごとの上限 */
  maxConnections: number;
  maxConnectionsPerAddress: number;
  /** 接続してから入室するまでに待つ時間（ミリ秒） */
  joinTimeout: number;
  /** 運営者の合言葉。無ければ、誰でも部屋を作れて、管理はできない */
  adminPassword?: string | undefined;
  /** 誰もいない部屋を残す時間（ミリ秒） */
  roomLifetime: number;
  /** 全部屋の絵・操作・会話に使うメモリの上限（バイト） */
  maxMemory: number;
  /** 部屋と管理の記録を保存するフォルダー。無ければ保存しない */
  dataDir?: string | undefined;
}

export const DEFAULTS: Options = {
  maxConnections: 300,
  maxConnectionsPerAddress: 20,
  joinTimeout: 10_000,
  roomLifetime: 24 * 60 * 60 * 1000,
  maxMemory: 512 * 1024 * 1024,
};

/** 入室時の絵と履歴の他に、送信待ちがこれを超えた接続は切り、再接続で同期させる */
const MAX_BUFFERED = 2 * 1024 * 1024;
/** 全員分の送信待ちがこれを超えている間は、入室を断る */
const MAX_TOTAL_BUFFERED = 256 * 1024 * 1024;

const ASSETS: Record<string, string> = {
  '/main.js': 'text/javascript; charset=utf-8',
  '/style.css': 'text/css; charset=utf-8',
};

const HEADERS = {
  'Cache-Control': 'no-cache',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
};

/** 入室している接続 */
interface Member {
  id: string;
  room: Room;
  author: number;
  address: string;
  admin: boolean;
  /** 理由を伝えて、部屋から出す */
  expel: (reason: string) => void;
}

/** すべての接続で共有するもの */
interface Shared {
  options: Options;
  visitors: Visitors;
  rooms: Map<string, Room>;
  members: Set<Member>;
  reports: Reports;
  bake: Bake;
  /** 送信待ちが多すぎるか */
  isBusy: () => boolean;
  /** 変わった分を保存する */
  save: () => Promise<void>;
}

/** `stop` は、接続を切り、変わった分を保存してから終わる */
export function createServer(clientDir: URL, change: Partial<Options> = {}): http.Server & { stop: () => Promise<void> } {
  const options = { ...DEFAULTS, ...change };
  const store = options.dataDir === undefined ? undefined : new Store(options.dataDir);
  const { bans, reports: savedReports } = store?.loadAdmin() ?? {};
  const records = store?.loadRooms() ?? [];
  const visitors = new Visitors(options.maxConnections, options.maxConnectionsPerAddress, bans);
  const reports = new Reports(savedReports);
  const baker = createBaker();
  const entered = new WeakMap<http.IncomingMessage, Visitor>();
  const rooms = new Map(records.map((record) => [record.id, Room.restore(baker.bake, record)]));
  const server = http.createServer((request, response) => {
    if (request.url === '/rooms') sendRooms(rooms, response);
    else void serveFile(clientDir, request, response);
  });
  const sockets = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: MAX_PAYLOAD,
    verifyClient: ({ req }: { req: http.IncomingMessage }, respond: (accept: boolean, status?: number) => void) => {
      if (!isSameOrigin(req)) return respond(false, 401);
      const visitor = visitors.enter(addressOf(req, options.addressHeader));
      if (!visitor) return respond(false, 429);
      entered.set(req, visitor);
      // 接続が成立する前に切れても数え漏らさないように、WebSocketではなく元のソケットで数える
      req.socket.once('close', () => visitors.leave(visitor));
      respond(true);
    },
  });
  const isBusy = () => [...sockets.clients].reduce((sum, { bufferedAmount }) => sum + bufferedAmount, 0) > MAX_TOTAL_BUFFERED;
  const save = async () => store?.save(rooms, () => ({ bans: visitors.bans, reports: reports.all }));
  const shared: Shared = { options, visitors, rooms, members: new Set(), reports, bake: baker.bake, isBusy, save };
  const responding = new WeakSet<WebSocket>();

  sockets.on('connection', (socket, request) => {
    responding.add(socket);
    socket.on('pong', () => responding.add(socket));
    acceptConnection(shared, socket, entered.get(request)!);
  });

  const heartbeat = setInterval(() => {
    visitors.sweep();
    for (const [id, room] of rooms) if (room.isDisposable(options.roomLifetime, unusedLifetime(options))) rooms.delete(id);
    for (const socket of sockets.clients) {
      if (!responding.delete(socket)) {
        socket.terminate();
        continue;
      }
      socket.ping();
      send(socket, { type: 'heartbeat' });
    }
  }, HEARTBEAT_INTERVAL);
  const saving = setInterval(save, SAVE_INTERVAL);
  server.on('close', () => {
    clearInterval(heartbeat);
    clearInterval(saving);
    baker.close();
  });

  const stop = () => {
    server.close();
    // 先に切り、保存を始めた後の操作を受理しない
    for (const socket of sockets.clients) socket.terminate();
    return save();
  };
  return Object.assign(server, { stop });
}

function acceptConnection(shared: Shared, socket: WebSocket, visitor: Visitor): void {
  const { options, visitors, rooms, members, reports, bake, isBusy, save } = shared;
  const { address } = visitor;
  const joinTimer = setTimeout(() => socket.terminate(), options.joinTimeout);
  const opLimit = new RateLimit(10, 120);
  const liveLimit = new RateLimit(60, 600);
  const chatLimit = new RateLimit(1, 10);
  let joined: Member | undefined;
  /** 運営者と確かめたか */
  let isAdmin = false;
  /** 中継している途中の線 */
  let liveId: string | undefined;

  /** まだ送り終えていない、入室時の絵と履歴の大きさ */
  let welcomeSize = 0;

  const deliver: Send = (data) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > welcomeSize + MAX_BUFFERED) socket.terminate();
    else socket.send(data);
  };

  const welcome: Send = (data) => {
    welcomeSize = Buffer.byteLength(data);
    socket.send(data, () => (welcomeSize = 0));
  };

  const isFull = () => {
    let bytes = 0;
    for (const room of rooms.values()) bytes += room.bytes;
    return bytes >= options.maxMemory;
  };

  const refuse = (reason: string, needsPassword = false) => {
    send(socket, { type: 'refused', reason, needsPassword });
    socket.close(1008);
  };

  /** 運営者か確かめる。違えば接続を断る */
  const logIn = (password: string): boolean => {
    isAdmin = options.adminPassword !== undefined && isSameText(password, options.adminPassword);
    if (!isAdmin) refuse('合言葉が違います。', true);
    return isAdmin;
  };

  const openAdmin = (password: string) => {
    clearTimeout(joinTimer);
    if (!visitor.joins.take()) return refuse('続けて試しすぎています。少し待ってからやり直してください。');
    if (options.adminPassword === undefined) {
      return refuse('ADMIN_PASSWORD が設定されていないため、管理画面は使えません。.env に設定して、サーバーを起動し直してください。');
    }
    if (logIn(password)) sendOverview();
  };

  const sendOverview = () => {
    const infos = [...rooms].map(([id, room]) => ({ id, ...room.info }));
    send(socket, { type: 'overview', rooms: infos, bans: visitors.bans, reports: [...reports.all] });
  };

  const closeRoom = (id: string) => {
    const room = rooms.get(id);
    if (!room) return;
    rooms.delete(id);
    for (const member of [...members]) if (member.room === room) member.expel('運営者がこの部屋を削除しました。');
    void save();
  };

  const report = ({ id, room, author }: Member, text: string) => {
    if (!visitor.reports.take()) return send(socket, { type: 'notice', text: '続けて通報しすぎています。少し待ってから送ってください。' });
    reports.add({ room: id, name: room.person(author)!.name, by: author, text });
    send(socket, { type: 'notice', text: '運営者に通報しました。' });
  };

  const join = ({ room: id, name, session, password, title, listed }: Extract<ClientMessage, { type: 'join' }>) => {
    clearTimeout(joinTimer);
    if (!visitor.joins.take()) return refuse('続けて入室しすぎています。少し待ってから入室してください。');
    if (options.adminPassword !== undefined && password !== '' && !logIn(password)) return;
    if (visitors.isBanned(address) && !isAdmin) return refuse('運営者の判断により、入室できません。');
    if (isBusy()) return refuse('サーバーが混み合っています。少し待ってから入室してください。');
    let room = rooms.get(id);
    if (!room) {
      if (options.adminPassword !== undefined && !isAdmin) {
        return refuse('この部屋はありません。部屋を作れるのは運営者だけです。', true);
      }
      if (rooms.size >= MAX_ROOMS) return refuse('サーバーの部屋の数が上限に達しています。');
      if (isFull()) return refuse('サーバーの容量が上限に達しています。');
      if (!isAdmin && !visitor.creations.take()) return refuse('続けて部屋を作りすぎています。しばらく待ってから作ってください。');
      room = new Room(bake, { title, listed });
      rooms.set(id, room);
    }
    if (room.memberCount >= MAX_MEMBERS && !isAdmin) return refuse('この部屋は満員です。');
    const author = room.join({ session, name, address, admin: isAdmin }, deliver, welcome, options.adminPassword !== undefined);
    joined = { id, room, author, address, admin: isAdmin, expel };
    members.add(joined);
  };

  const submit = ({ room, author }: { room: Room; author: number }, op: Op) => {
    let reason: string | undefined;
    if (isFull()) reason = 'サーバーの容量が上限に達しているため、描けません。';
    else if (!opLimit.take() || !visitor.work.take(costOf(op))) reason = '続けて操作しすぎているため、一部の操作を取り消しました。';
    else reason = room.submit(op, author);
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

  const leave = () => {
    if (!joined) return;
    const { id, room } = joined;
    members.delete(joined);
    joined = undefined;
    room.leave(deliver);
    cancelLive(room);
    // 運営者が削除した後に、同じIDで作り直された部屋は消さない
    if (rooms.get(id) === room && room.isDisposable(options.roomLifetime, unusedLifetime(options))) rooms.delete(id);
  };

  const expel = (reason: string) => {
    refuse(reason);
    leave();
  };

  const ban = ({ id, room }: Member, by: number, erase: boolean) => {
    const person = room.person(by);
    if (!person || person.admin) return send(socket, { type: 'notice', text: 'この人は追い出せません。' });
    // 運営者自身が入れなくならないように、同じIPの人は、その接続だけを切る
    const isNear = person.address === address;
    if (!isNear) visitors.ban(person.address, person.name, id);
    for (const member of [...members]) {
      const isTarget = isNear ? member.room === room && member.author === by : member.address === person.address;
      if (isTarget && !member.admin) member.expel('運営者の判断により、退室になりました。');
    }
    room.dismiss(by);
    if (erase) room.erase(by);
    const text = isNear
      ? `${person.name} さんを退室させました。同じIPなので、入室は禁止していません。`
      : `${person.name} さんを追い出しました。`;
    send(socket, { type: 'notice', text });
  };

  const chat = ({ room, author }: Member, { id, text }: { id: string; text: string }) => {
    if (chatLimit.take()) room.chat(id, text, author);
    else send(socket, { type: 'rejected', id, reason: '続けて発言しすぎています。少し待ってから送ってください。' });
  };

  socket.on('message', (data, isBinary) => {
    // close() の後も、相手が応じるまでは届く
    if (socket.readyState !== WebSocket.OPEN) return;
    const message = isBinary ? null : parseClientMessage(String(data));
    if (message?.type === 'join' && !joined && !isAdmin) join(message);
    else if (message?.type === 'op' && joined) submit(joined, message.op);
    else if (message?.type === 'live' && joined) relayLive(joined.room, message);
    else if (message?.type === 'chat' && joined) chat(joined, message);
    else if (message?.type === 'saved' && joined) {
      // 絵は保存できているので、上限を超えた知らせは黙って捨てる
      if (chatLimit.take()) joined.room.announceSaved(joined.author);
    } else if (message?.type === 'report' && joined && options.adminPassword !== undefined) report(joined, message.text);
    else if (message?.type === 'admin' && !joined && !isAdmin) openAdmin(message.password);
    else if (message?.type === 'people' && joined?.admin) send(socket, { type: 'people', people: joined.room.people() });
    else if (message?.type === 'ban' && joined?.admin) ban(joined, message.by, message.erase);
    else if (message?.type === 'removeChat' && joined?.admin) joined.room.removeChat(message.id);
    else if (message?.type === 'overview' && isAdmin) sendOverview();
    else if (message?.type === 'closeRoom' && isAdmin) {
      closeRoom(message.room);
      sendOverview();
    } else if (message?.type === 'unban' && isAdmin) {
      visitors.unban(message.address);
      sendOverview();
    } else if (message?.type === 'dismissReport' && isAdmin) {
      reports.dismiss(message.id);
      sendOverview();
    } else refuse('通信の内容が正しくありません。ページを再読み込みしてください。');
  });
  // 大きすぎる受信などの後始末は close で行う。未処理の error でサーバーを止めない
  socket.on('error', () => {});
  socket.on('close', () => {
    clearTimeout(joinTimer);
    leave();
  });
}

/** 何も残っていない部屋を残す時間。運営者が作った部屋は、使われる前に退室しても消さない */
function unusedLifetime({ adminPassword, roomLifetime }: Options): number {
  return adminPassword === undefined ? 0 : roomLifetime;
}

function send(socket: WebSocket, message: ServerMessage): void {
  socket.send(JSON.stringify(message));
}

/** 比べる時間の差から合言葉を推測されないように、ハッシュを比べる */
function isSameText(a: string, b: string): boolean {
  const [hashA, hashB] = [a, b].map((text) => createHash('sha256').update(text).digest());
  return timingSafeEqual(hashA!, hashB!);
}

/** 別のサイトのページから、手元のサーバーへ接続されるのを防ぐ。ブラウザ以外は Origin を送らない */
function isSameOrigin({ headers: { origin, host } }: http.IncomingMessage): boolean {
  return origin === undefined || URL.parse(origin)?.host === host;
}

function sendRooms(rooms: ReadonlyMap<string, Room>, response: http.ServerResponse): void {
  const list: ListedRoom[] = [...rooms]
    .filter(([, { settings }]) => settings.listed)
    .map(([id, { settings, memberCount }]) => ({ id, title: settings.title, members: memberCount }));
  list.sort((a, b) => b.members - a.members);
  response.writeHead(200, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(list));
}

async function serveFile(clientDir: URL, request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
  const path = request.url?.split('?')[0] ?? '/';
  const isPage = path === '/' || path === '/admin' || (path.startsWith('/room/') && isRoomId(path.slice('/room/'.length)));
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
