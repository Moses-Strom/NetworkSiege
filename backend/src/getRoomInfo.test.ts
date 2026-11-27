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

const roomId = ' get-room-info-room ';
const invalidPayload = 'Invalid room info payload';
const invalidSession = 'Invalid or expired session';
const membershipRequired = 'Authentication required to get room info';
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
  const socket = connectClient('http://127.0.0.1:' + port, { transports: ['websocket'] });
  clients.add(socket);
  await nextEvent(socket, 'connect');
  return socket;
}

async function createSession(socket: TestClient): Promise<GuestSession> {
  const created = nextEvent(socket, 'session-created');
  socket.emit('create-session');
  return await created as GuestSession;
}

function snapshotState() {
  return structuredClone({
    rooms: getActiveMatches(),
    adapterRooms: io.sockets.adapter.rooms,
    socketRooms: new Map([...io.sockets.sockets].map(([id, socket]) => [id, socket.rooms]))
  });
}

async function expectRejected(socket: TestClient, args: unknown[], message: string): Promise<void> {
  const before = snapshotState();
  const receivedRoomInfo = jest.fn();
  socket.on('room-info', receivedRoomInfo);
  try {
    const error = nextEvent(socket, 'error');
    socket.emit('get-room-info', ...args);
    await expect(error).resolves.toEqual({ message });

    // Drain replies without using the guest-creation budget as a transport fence.
    const drained = nextEvent(socket, 'test-pong');
    socket.emit('test-ping');
    await drained;
    expect(receivedRoomInfo).not.toHaveBeenCalled();
    expect(snapshotState()).toEqual(before);
  } finally {
    socket.off('room-info', receivedRoomInfo);
  }
}

beforeAll(async () => {
  io.on('connection', socket => socket.on('test-ping', () => socket.emit('test-pong')));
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

  const created = nextEvent(owner, 'room-created');
  owner.emit('create-room', {
    roomId,
    credential: ownerSession.credential,
    config: {
      maxRedPlayers: 1,
      maxBluePlayers: 1,
      maxSpectators: 0,
      difficulty: 'normal',
      durationMinutes: 30,
      seed: 'get-room-info-test'
    }
  });
  await expect(created).resolves.toEqual({ roomId });

  const joined = nextEvent(owner, 'room-snapshot');
  owner.emit('join-room', { roomId, credential: ownerSession.credential });
  await joined;
  expect([...getActiveMatches().get(roomId)!.players.keys()]).toEqual([ownerSession.playerId]);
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

it('returns the existing room-info shape to an authenticated non-owner member', async () => {
  const guest = await createSession(visitor);
  const request = { roomId, credential: guest.credential };
  visitor.emit('join-room', request);

  const info = nextEvent(visitor, 'room-info');
  visitor.emit('get-room-info', request);
  await expect(info).resolves.toEqual({
    roomId,
    players: [ownerSession.playerId, guest.playerId],
    phase: 'lobby'
  });
});

it.each([
  { name: 'no payload', args: [] },
  { name: 'a null payload', args: [null] },
  { name: 'an array payload', args: [[]] },
  { name: 'a string payload', args: ['room-info'] }
])('rejects $name', async ({ args }) => {
  await expectRejected(owner, args, invalidPayload);
});

it.each([
  { name: 'missing', value: undefined },
  { name: 'null', value: null },
  { name: 'numeric', value: 123 },
  { name: 'boolean', value: true },
  { name: 'object', value: {} },
  { name: 'array', value: [] },
  { name: 'empty', value: '' },
  { name: 'whitespace-only', value: ' \t ' }
])('rejects a room ID or credential when its value is $name', async ({ value }) => {
  await expectRejected(owner, [{ roomId: value, credential: ownerSession.credential }], invalidPayload);
  await expectRejected(owner, [{ roomId, credential: value }], invalidPayload);
});

it('rejects binary values for fields that require strings', async () => {
  await expectRejected(owner, [{ roomId: Buffer.from(roomId), credential: ownerSession.credential }], invalidPayload);
  await expectRejected(owner, [{ roomId, credential: Buffer.from(ownerSession.credential) }], invalidPayload);
});

it.each(['unknown', 'expired', 'revoked'])('rejects an %s credential', async (status) => {
  const { credential } = ownerSession;
  if (status === 'expired') {
    sessionManager.validateSession(credential)!.expiresAt.setTime(Date.now() - 1);
  } else if (status === 'revoked') {
    sessionManager.revokeSession(credential);
  }

  await expectRejected(owner, [{ roomId, credential: status === 'unknown' ? 'unknown-credential' : credential }], invalidSession);
});

it('rejects a nonmember even when the request claims the room owner ID', async () => {
  const guest = await createSession(visitor);
  await expectRejected(visitor, [{ roomId, credential: guest.credential, playerId: ownerSession.playerId }], membershipRequired);
});

it('rejects a nonexistent room with a valid credential', async () => {
  await expectRejected(owner, [{ roomId: 'missing-room', credential: ownerSession.credential }], membershipRequired);
});
