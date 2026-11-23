import { EventEmitter, once } from 'events';
import { AddressInfo } from 'net';
import path from 'path';
import { io, server } from './index';
import { clearAllMatchRooms, getActiveMatches, lobbyChannel } from './matchManager';
import { SessionManager } from './sessionManager';

type TestClient = EventEmitter & { id: string; disconnect: () => void };
type GuestSession = ReturnType<SessionManager['createSession']>;

// Use the real client bundled with Socket.IO and Node's built-in WebSocket.
const connectClient: (url: string, options: { transports: string[] }) => TestClient =
  require(path.join(path.dirname(require.resolve('socket.io/package.json')), 'client-dist/socket.io.js')).io;

const roomId = 'start-match-room';
const invalidPayload = 'Invalid start match payload';
const invalidSession = 'Invalid or expired session';
const membershipRequired = 'Authentication required to start match';
const notAuthorized = 'You are not authorized to start the match';
const clients = new Set<TestClient>();
let owner: TestClient;
let visitor: TestClient;
let ownerSession: GuestSession;
let sessionManager: SessionManager;

function nextEvent(socket: TestClient, event: string): Promise<unknown> {
  return once(socket, event, { signal: AbortSignal.timeout(2000) }).then(([data]) => data);
}

async function connect(): Promise<TestClient> {
  const { port } = server.address() as AddressInfo;
  const socket = connectClient(`http://127.0.0.1:${port}`, { transports: ['websocket'] });
  clients.add(socket);
  await nextEvent(socket, 'connect');
  return socket;
}

async function createSession(socket: TestClient): Promise<GuestSession> {
  const created = nextEvent(socket, 'session-created');
  socket.emit('create-session');
  return await created as GuestSession;
}

async function createRoom(socket: TestClient, id: string, credential: string): Promise<void> {
  const created = nextEvent(socket, 'room-created');
  socket.emit('create-room', {
    roomId: id,
    credential,
    config: {
      maxRedPlayers: 1,
      maxBluePlayers: 1,
      maxSpectators: 0,
      difficulty: 'normal',
      durationMinutes: 30,
      seed: 'start-match-test'
    }
  });
  await expect(created).resolves.toEqual({ roomId: id });
}

function getRoomInfo(socket: TestClient, request: { roomId: string; credential: string }): Promise<unknown> {
  const result = nextEvent(socket, 'room-info');
  socket.emit('get-room-info', request);
  return result;
}

function snapshotState() {
  return {
    rooms: [...getActiveMatches()].map(([id, room]) => ({
      id,
      phase: room.phase,
      ownerPlayerId: room.ownerPlayerId,
      players: [...room.players]
    })),
    adapterRooms: [...io.sockets.adapter.rooms].map(([id, members]) => [id, [...members]]),
    socketRooms: [...io.sockets.sockets].map(([id, socket]) => [id, [...socket.rooms]])
  };
}

async function expectRejected(socket: TestClient, args: unknown[], message: string): Promise<void> {
  const before = snapshotState();
  const error = nextEvent(socket, 'error');
  socket.emit('start-match', ...args);
  await expect(error).resolves.toEqual({ message });
  expect(snapshotState()).toEqual(before);
}

beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
});

afterAll(async () => {
  await io.close();
});

beforeEach(async () => {
  owner = await connect();
  visitor = await connect();
  const create = jest.spyOn(SessionManager.prototype, 'createSession');
  try {
    ownerSession = await createSession(owner);
    sessionManager = create.mock.contexts[0];
  } finally {
    create.mockRestore();
  }

  await createRoom(owner, roomId, ownerSession.credential);
  const request = { roomId, credential: ownerSession.credential };
  owner.emit('join-room', request);
  await expect(getRoomInfo(owner, request)).resolves.toEqual({
    roomId,
    players: [ownerSession.playerId],
    phase: 'lobby'
  });
  expect(getActiveMatches().get(roomId)?.ownerPlayerId).toBe(ownerSession.playerId);
  expect(io.sockets.adapter.rooms.get(lobbyChannel(roomId))).toEqual(new Set([owner.id]));
});

afterEach(async () => {
  await Promise.all([...clients].map(async (socket) => {
    const serverSocket = io.sockets.sockets.get(socket.id);
    const disconnected = serverSocket && once(serverSocket, 'disconnect', { signal: AbortSignal.timeout(2000) });
    socket.disconnect();
    await disconnected;
  }));
  clients.clear();
  sessionManager?.clearAllSessions();
  clearAllMatchRooms();
});

it('lets the lobby owner start the match and rejects a second start', async () => {
  const request = { roomId, credential: ownerSession.credential };
  const guest = await createSession(visitor);
  const guestRequest = { roomId, credential: guest.credential };
  visitor.emit('join-room', guestRequest);
  await getRoomInfo(visitor, guestRequest);
  for (const [socket, session, role] of [[owner, ownerSession, 'red'], [visitor, guest, 'blue']] as const) {
    socket.emit('set-player-role', { roomId, ...session, role });
    socket.emit('set-ready', { roomId, ...session, isReady: true });
    await getRoomInfo(socket, { roomId, credential: session.credential });
  }
  owner.emit('start-match', request);
  await expect(getRoomInfo(owner, request)).resolves.toEqual({
    roomId,
    players: [ownerSession.playerId, guest.playerId],
    phase: 'preparation'
  });
  await expectRejected(owner, [request], notAuthorized);
});

it.each([
  { name: 'no payload', args: [] },
  { name: 'a null payload', args: [null] },
  { name: 'an array payload', args: [[]] },
  { name: 'a string payload', args: ['start'] }
])('rejects $name', async ({ args }) => {
  await expectRejected(owner, args, invalidPayload);
});

it.each([
  { name: 'missing', value: undefined },
  { name: 'null', value: null },
  { name: 'numeric', value: 123 },
  { name: 'boolean', value: true },
  { name: 'object', value: { value: 'test' } },
  { name: 'array', value: ['test'] },
  { name: 'empty', value: '' },
  { name: 'whitespace-only', value: ' \t ' }
])('rejects a $name room ID or credential', async ({ value }) => {
  await expectRejected(owner, [{ roomId: value, credential: ownerSession.credential }], invalidPayload);
  await expectRejected(owner, [{ roomId, credential: value }], invalidPayload);
});

it('rejects a valid credential sent as binary data', async () => {
  await expectRejected(owner, [{ roomId, credential: Buffer.from(ownerSession.credential) }], invalidPayload);
});

it('rejects an unauthenticated client with an unknown credential', async () => {
  await expectRejected(visitor, [{ roomId, credential: '0'.repeat(64) }], invalidSession);
});

it('rejects an expired owner credential', async () => {
  sessionManager.validateSession(ownerSession.credential)!.expiresAt.setTime(Date.now() - 1);
  await expectRejected(owner, [{ roomId, credential: ownerSession.credential }], invalidSession);
});

it('rejects a revoked owner credential', async () => {
  sessionManager.revokeSession(ownerSession.credential);
  await expectRejected(owner, [{ roomId, credential: ownerSession.credential }], invalidSession);
});

it('rejects a player belonging to a different room even when they claim the target owner ID', async () => {
  const guest = await createSession(visitor);
  const otherRoomId = 'other-start-match-room';
  await createRoom(visitor, otherRoomId, guest.credential);
  const otherRequest = { roomId: otherRoomId, credential: guest.credential };
  visitor.emit('join-room', otherRequest);
  await expect(getRoomInfo(visitor, otherRequest)).resolves.toEqual({
    roomId: otherRoomId,
    players: [guest.playerId],
    phase: 'lobby'
  });
  await expectRejected(
    visitor,
    [{ roomId, credential: guest.credential, playerId: ownerSession.playerId }],
    membershipRequired
  );
});

it('rejects a room member who does not own the room', async () => {
  const guest = await createSession(visitor);
  const request = { roomId, credential: guest.credential };
  visitor.emit('join-room', request);
  await expect(getRoomInfo(visitor, request)).resolves.toEqual({
    roomId,
    players: [ownerSession.playerId, guest.playerId],
    phase: 'lobby'
  });
  await expectRejected(visitor, [request], notAuthorized);
});

it('rejects a nonexistent room', async () => {
  await expectRejected(owner, [{ roomId: 'missing-start-match-room', credential: ownerSession.credential }], membershipRequired);
});
